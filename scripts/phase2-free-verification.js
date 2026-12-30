#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const testFiles = [
  "src/api/email-delivery-provider.test.js",
  "src/security/mfa-cryptography.test.js",
  "src/security/mfa-store.test.js",
  "src/security/mfa-service.test.js",
  "src/security/mfa-keyring.test.js",
  "src/security/mfa-keyring-backup.test.js",
  "src/api/postgresql-host-pool.test.js",
  "src/security/postgresql-rate-limiter.integration.test.js",
  "src/security/r2-immutable-audit-store.test.js",
  "src/security/r2-audit-access-policy.test.js",
  "src/security/r2-bucket-lock-verifier.test.js",
  "scripts/phase2-r2-lock-check.test.js",
  "src/security/authentication-system-restore-integration.test.js",
  "scripts/deployment-smoke-check.test.js",
  "scripts/authenticated-staging-e2e.test.js",
  "scripts/phase2-security-review-package.test.js"
];

console.log("BalaBase Phase 2 — free/local verification suite");
console.log("This suite tests local code and mocked providers. It does not certify external provider setup.");
console.log("PostgreSQL integration runs only when BALABASE_RUN_POSTGRES_INTEGRATION=true and BALABASE_TEST_POSTGRES_URL are supplied.");
console.log("Authenticated staging E2E against a live deployment remains a separate, explicitly configured operation.");
console.log("");

const result = spawnSync(process.execPath, ["--test", ...testFiles], {
  stdio: "inherit",
  env: process.env
});

if (result.error) {
  console.error("Unable to start the Phase 2 local verification suite.");
  process.exitCode = 1;
} else {
  process.exitCode = result.status === null ? 1 : result.status;
}
