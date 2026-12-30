import { isAbsolute } from "node:path";

function inspectModulePath(value, label) {
  if (value === undefined || value === null || value === "") return { status: "pending", reason: `${label} is not configured.` };
  if (typeof value !== "string" || !value.trim() || !isAbsolute(value)) return { status: "invalid", reason: `${label} must be an absolute path.` };
  return { status: "configured", reason: `${label} path is configured; provider connectivity is not verified.` };
}

export function inspectPhase2ProviderConfiguration(env = process.env) {
  const email = inspectModulePath(env.BALABASE_EMAIL_DELIVERY_MODULE, "Email delivery module");
  const hasPoolModule = typeof env.BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE === "string" && env.BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE.trim().length > 0;
  const hasPostgresUrl = typeof env.BALABASE_POSTGRES_RATE_LIMIT_URL === "string" && env.BALABASE_POSTGRES_RATE_LIMIT_URL.trim().length > 0;
  let postgres;
  if (!hasPoolModule && !hasPostgresUrl) postgres = { status: "pending", reason: "Shared PostgreSQL pool and connection URL are not configured." };
  else if (!hasPoolModule || !hasPostgresUrl) postgres = { status: "invalid", reason: "Both PostgreSQL pool module and connection URL must be configured together." };
  else if (!isAbsolute(env.BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE)) postgres = { status: "invalid", reason: "PostgreSQL pool module path must be absolute." };
  else if (!(env.BALABASE_POSTGRES_RATE_LIMIT_URL.toLowerCase().startsWith("postgres://") || env.BALABASE_POSTGRES_RATE_LIMIT_URL.toLowerCase().startsWith("postgresql://"))) postgres = { status: "invalid", reason: "PostgreSQL connection URL must use postgres:// or postgresql://." };
  else postgres = { status: "configured", reason: "PostgreSQL settings are present; database connectivity and multi-instance sharing are not verified." };

  let mfa;
  if (!env.BALABASE_MFA_ENCRYPTION_KEY) mfa = { status: "pending", reason: "MFA encryption key is not provisioned." };
  else if (!/^[a-f0-9]{64}$/i.test(env.BALABASE_MFA_ENCRYPTION_KEY)) mfa = { status: "invalid", reason: "MFA encryption key must be exactly 64 hexadecimal characters." };
  else mfa = { status: "configured", reason: "MFA key format is valid; secret custody, backup, rotation, and recovery are not verified." };

  const audit = inspectModulePath(env.BALABASE_SECURITY_AUDIT_ANCHOR_MODULE, "Immutable audit provider module");
  const intervalRaw = env.BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS;
  let auditInterval = { status: "configured", reason: "Default audit anchor interval will be used." };
  if (intervalRaw !== undefined && intervalRaw !== "") {
    const interval = Number(intervalRaw);
    auditInterval = Number.isSafeInteger(interval) && interval >= 60000 && interval <= 86400000
      ? { status: "configured", reason: "Audit anchor interval is within the supported range." }
      : { status: "invalid", reason: "Audit anchor interval must be between 60000 and 86400000 milliseconds." };
  }

  const components = { email, postgres, mfa, immutableAudit: audit, auditInterval };
  const statuses = Object.values(components).map(item => item.status);
  const status = statuses.includes("invalid") ? "invalid" : statuses.includes("pending") ? "pending" : "configured-not-verified";
  return Object.freeze({
    status,
    components: Object.freeze(Object.fromEntries(Object.entries(components).map(([key, value]) => [key, Object.freeze(value)]))),
    note: "Configuration presence and format only. This report never proves provider connectivity, immutability, secret custody, delivery, or production readiness."
  });
}
