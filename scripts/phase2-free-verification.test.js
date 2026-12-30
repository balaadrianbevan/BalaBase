import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const script = readFileSync(new URL("./phase2-free-verification.js", import.meta.url), "utf8");

test("free verification suite covers all seven acceptance areas without claiming external acceptance", () => {
  const required = [
    "email-delivery-provider.test.js",
    "mfa-keyring.test.js",
    "postgresql-host-pool.test.js",
    "postgresql-rate-limiter.integration.test.js",
    "r2-immutable-audit-store.test.js",
    "authentication-system-restore-integration.test.js",
    "deployment-smoke-check.test.js"
  ];
  for (const file of required) assert.ok(script.includes(file), `Missing local verification coverage: ${file}`);
  assert.match(script, /does not certify external provider setup/);
  assert.match(script, /Authenticated staging E2E against a live deployment remains a separate/);
});
