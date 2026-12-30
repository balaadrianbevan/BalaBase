import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectPhase2ProviderConfiguration } from "./phase2-provider-config.js";

const complete = {
  BALABASE_EMAIL_DELIVERY_MODULE: "/opt/balabase/email.mjs",
  BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE: "/opt/balabase/postgres-pool.mjs",
  BALABASE_POSTGRES_RATE_LIMIT_URL: "postgresql://user:secret@example.invalid/db",
  BALABASE_MFA_ENCRYPTION_KEY: "a".repeat(64),
  BALABASE_SECURITY_AUDIT_ANCHOR_MODULE: "/opt/balabase/audit-anchor.mjs",
  BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS: "60000"
};

test("Phase 2 preflight reports missing providers without exposing secrets", () => {
  const result = inspectPhase2ProviderConfiguration({});
  assert.equal(result.status, "pending");
  assert.equal(result.components.email.status, "pending");
  assert.equal(result.components.postgres.status, "pending");
  assert.equal(result.components.mfa.status, "pending");
  assert.equal(result.components.immutableAudit.status, "pending");
  assert.equal(JSON.stringify(result).includes("private@example.invalid"), false);
  assert.equal(JSON.stringify(result).includes("a".repeat(64)), false);
});

test("Phase 2 preflight recognizes configured formats without claiming verification", () => {
  const result = inspectPhase2ProviderConfiguration(complete);
  assert.equal(result.status, "configured-not-verified");
  for (const component of Object.values(result.components)) assert.equal(component.status, "configured");
  assert.match(result.note, /never proves provider connectivity/);
  assert.equal(JSON.stringify(result).includes("postgresql://"), false);
  assert.equal(JSON.stringify(result).includes("a".repeat(64)), false);
});

test("Phase 2 preflight rejects partial PostgreSQL configuration", () => {
  const result = inspectPhase2ProviderConfiguration({ BALABASE_POSTGRES_RATE_LIMIT_URL: "postgres://user:secret@example.invalid/db" });
  assert.equal(result.components.postgres.status, "invalid");
});

test("Phase 2 preflight rejects malformed module paths and MFA keys", () => {
  const result = inspectPhase2ProviderConfiguration({
    BALABASE_EMAIL_DELIVERY_MODULE: "./email.mjs",
    BALABASE_MFA_ENCRYPTION_KEY: "not-a-key",
    BALABASE_SECURITY_AUDIT_ANCHOR_MODULE: "relative.mjs"
  });
  assert.equal(result.components.email.status, "invalid");
  assert.equal(result.components.mfa.status, "invalid");
  assert.equal(result.components.immutableAudit.status, "invalid");
  assert.equal(result.status, "invalid");
});

test("Phase 2 preflight rejects unsupported audit intervals", () => {
  const result = inspectPhase2ProviderConfiguration({ BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS: "1000" });
  assert.equal(result.components.auditInterval.status, "invalid");
});
