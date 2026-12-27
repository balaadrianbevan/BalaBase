import process from "node:process";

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
    redirect: "error"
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

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  try {
    const result = await runHealthSmokeCheck(process.env.BALABASE_SMOKE_BASE_URL);
    console.log(`BalaBase smoke check passed: ${result.origin} returned HTTP ${result.status} and status ${result.health}.`);
  } catch (error) {
    console.error(`BalaBase smoke check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
