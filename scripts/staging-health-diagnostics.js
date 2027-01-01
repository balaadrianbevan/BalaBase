#!/usr/bin/env node
/*
 * BalaBase staging readiness diagnostics.
 * Reports only allow-listed readiness fields; never prints provider errors,
 * paths, credentials, request headers or database details.
 */

import process from "node:process";

export function validateDiagnosticsTarget(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("A staging health URL is required.");
  }
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password ||
      url.search || url.hash || url.pathname !== "/") {
    throw new TypeError("Diagnostics target must be an HTTPS origin without credentials or path.");
  }
  return url.origin;
}

export function summarizeReadiness(payload) {
  const readiness = payload?.readiness;
  const source = Array.isArray(readiness?.services) ? readiness.services : [];
  const worker = payload?.runtime?.compute?.worker;
  const registeredFunctions = Array.isArray(worker?.registeredFunctions)
    ? worker.registeredFunctions.filter(name =>
        typeof name === "string" && /^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(name)
      ).slice(0, 100)
    : [];
  const workerCounter = key => Number.isSafeInteger(worker?.[key]) && worker[key] >= 0
    ? worker[key]
    : null;
  const computeWorker = Object.freeze({
    running: typeof worker?.running === "boolean" ? worker.running : null,
    registeredFunctions,
    claimed: workerCounter("claimed"),
    succeeded: workerCounter("succeeded"),
    retried: workerCounter("retried"),
    failed: workerCounter("failed")
  });
  const services = source.map(service => ({
    name: typeof service?.name === "string" ? service.name.slice(0, 64) : "unknown",
    critical: service?.critical === true,
    healthy: service?.healthy === true,
    status: ["healthy", "unhealthy", "timeout", "error"].includes(service?.status)
      ? service.status
      : "unknown",
    latencyMs: Number.isFinite(service?.latencyMs) && service.latencyMs >= 0
      ? Math.min(Math.round(service.latencyMs), 300000)
      : null
  }));
  return Object.freeze({
    service: payload?.service === "BalaBase" ? "BalaBase" : "unknown",
    httpStatus: null,
    overallStatus: ["operational", "degraded", "unavailable"].includes(payload?.status)
      ? payload.status
      : "unknown",
    readinessStatus: ["ready", "degraded"].includes(readiness?.status)
      ? readiness.status
      : "unknown",
    healthy: readiness?.healthy === true,
    serviceCount: services.length,
    unhealthyCriticalServices: services
      .filter(item => item.critical && !item.healthy)
      .map(item => item.name),
    computeWorker,
    services
  });
}

export async function collectStagingReadiness(url, fetchImplementation = fetch) {
  const origin = validateDiagnosticsTarget(url);
  let response;
  try {
    response = await fetchImplementation(`${origin}/health`, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    return Object.freeze({ reachable: false, httpStatus: null, diagnostic: "health_endpoint_unreachable" });
  }

  let payload = null;
  try { payload = await response.json(); } catch {}
  const summary = summarizeReadiness(payload);
  return Object.freeze({
    reachable: true,
    httpStatus: response.status,
    diagnostic: response.status === 200 ? "health_endpoint_responded" : "health_endpoint_not_ready",
    readiness: Object.freeze({ ...summary, httpStatus: response.status })
  });
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  try {
    const target = process.env.BALABASE_DIAGNOSTICS_BASE_URL;
    const result = await collectStagingReadiness(target);
    // This diagnostic is intentionally non-blocking and must not mask the
    // authenticated E2E result that it is explaining.
    console.log(`BalaBase staging readiness diagnostics: ${JSON.stringify(result)}`);
  } catch (error) {
    console.log(`BalaBase staging readiness diagnostics unavailable: ${error.message}`);
  }
}
