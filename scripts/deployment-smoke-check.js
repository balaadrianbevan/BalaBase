import process from "node:process";

const PROTECTED_API_PROBES = Object.freeze([
  { path: "/api/auth/me", label: "authentication current-user endpoint" },
  { path: "/api/projects", label: "project API" },
  {
    path: "/api/storage/projects/smoke-check/files",
    label: "file-storage API"
  }
]);

export function validateSmokeTarget(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("BALABASE_SMOKE_BASE_URL must be configured.");
  }

  const url = new URL(value);
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);

  if (url.protocol !== "https:" && !(localHost && url.protocol === "http:")) {
    throw new TypeError("Smoke checks require HTTPS except for localhost development targets.");
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError("Smoke target must not contain credentials, query parameters, or fragments.");
  }

  return url.origin;
}

export async function runHealthSmokeCheck(baseUrl, fetchImplementation = fetch) {
  const origin = validateSmokeTarget(baseUrl);
  const response = await fetchImplementation(`${origin}/health`, {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
    credentials: "omit"
  });

  if (response.status !== 200) {
    throw new Error(`Health endpoint returned HTTP ${response.status}; expected 200.`);
  }

  const payload = await response.json();

  if (
    payload?.success !== true ||
    payload?.service !== "BalaBase" ||
    payload?.status !== "operational"
  ) {
    throw new Error("Health endpoint did not report a fully operational BalaBase service.");
  }

  return Object.freeze({
    passed: true,
    origin,
    status: response.status,
    service: payload.service,
    health: payload.status
  });
}

export async function runApiBoundarySmokeCheck(baseUrl, fetchImplementation = fetch) {
  const origin = validateSmokeTarget(baseUrl);
  const results = [];

  for (const probe of PROTECTED_API_PROBES) {
    const response = await fetchImplementation(`${origin}${probe.path}`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(10000),
      redirect: "error",
      credentials: "omit"
    });

    if (response.status !== 401) {
      throw new Error(
        `${probe.label} returned HTTP ${response.status} without a session; expected 401.`
      );
    }

    const payload = await response.json();

    if (payload?.success !== false || typeof payload?.error !== "string") {
      throw new Error(
        `${probe.label} did not return the expected unauthenticated error response.`
      );
    }

    results.push(Object.freeze({
      path: probe.path,
      status: response.status,
      rejectedWithoutSession: true
    }));
  }

  return Object.freeze({
    passed: true,
    origin,
    checked: results.length,
    results: Object.freeze(results)
  });
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  try {
    const baseUrl = process.env.BALABASE_SMOKE_BASE_URL;
    const health = await runHealthSmokeCheck(baseUrl);
    const api = await runApiBoundarySmokeCheck(baseUrl);

    console.log(
      `BalaBase smoke check passed: ${health.origin} returned HTTP ${health.status} and status ${health.health}; ${api.checked} protected API endpoints rejected unauthenticated requests with HTTP 401.`
    );
  } catch (error) {
    console.error(`BalaBase smoke check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
