const DEFAULT_PREFIX = "security-audit/anchors/";

function validRetention(condition, now) {
  if (!condition || typeof condition !== "object") return false;
  if (condition.type === "Indefinite") return true;
  if (condition.type === "Age") return Number.isSafeInteger(condition.maxAgeSeconds) && condition.maxAgeSeconds > 0;
  if (condition.type === "Date") {
    const timestamp = Date.parse(condition.date);
    return Number.isFinite(timestamp) && timestamp > now;
  }
  return false;
}

export async function verifyR2BucketLock({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  requiredPrefix = DEFAULT_PREFIX
} = {}) {
  const accountId = env.BALABASE_R2_ACCOUNT_ID;
  const bucket = env.BALABASE_R2_BUCKET;
  const token = env.BALABASE_CLOUDFLARE_READ_TOKEN;
  if (![accountId, bucket, token].every(value => typeof value === "string" && value.trim())) {
    return { status: "pending", reason: "R2 account, bucket, and Cloudflare read token must be configured." };
  }
  if (!/^[a-f0-9]{32}$/i.test(accountId) || !/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(bucket)) {
    return { status: "invalid", reason: "R2 account ID or bucket name has an invalid format." };
  }
  if (typeof fetchImpl !== "function") {
    return { status: "unavailable", reason: "Fetch is unavailable; bucket-lock status was not checked." };
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/lock`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
    });
  } catch {
    return { status: "unavailable", reason: "Cloudflare bucket-lock read request failed; credentials and provider access were not verified." };
  }
  if (!response?.ok) {
    return { status: "unavailable", reason: "Cloudflare did not return a successful bucket-lock response." };
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { status: "invalid-response", reason: "Cloudflare bucket-lock response was not valid JSON." };
  }
  if (payload?.success !== true || !Array.isArray(payload?.result?.rules)) {
    return { status: "invalid-response", reason: "Cloudflare bucket-lock response did not contain a valid rules list." };
  }

  const matching = payload.result.rules.filter(rule =>
    rule?.enabled === true &&
    typeof rule.prefix === "string" &&
    (rule.prefix === "" || requiredPrefix.startsWith(rule.prefix)) &&
    validRetention(rule.condition, now)
  );
  if (matching.length === 0) {
    return { status: "unprotected", reason: "No enabled retention rule with a valid condition covers the audit-anchor prefix." };
  }

  return {
    status: "verified",
    reason: "Cloudflare confirms an enabled bucket-lock retention rule covers the audit-anchor prefix.",
    matchingRuleCount: matching.length,
    requiredPrefix
  };
}
