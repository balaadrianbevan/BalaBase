import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./phase2-preflight.js", import.meta.url));
const validEnv = {
  PATH: process.env.PATH,
  BALABASE_EMAIL_DELIVERY_MODULE: "/opt/balabase/email.mjs",
  BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE: "/opt/balabase/postgres-pool.mjs",
  BALABASE_POSTGRES_RATE_LIMIT_URL: "postgres://user:private@example.invalid/db",
  BALABASE_MFA_ENCRYPTION_KEY: "b".repeat(64),
  BALABASE_SECURITY_AUDIT_ANCHOR_MODULE: "/opt/balabase/audit.mjs"
};

test("Phase 2 preflight CLI is informational by default", () => {
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /"status": "pending"/);
});

test("Phase 2 preflight strict mode fails while providers are pending", () => {
  const result = spawnSync(process.execPath, [script, "--strict"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(result.status, 1);
});

test("Phase 2 preflight CLI never prints connection strings or MFA keys", () => {
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: validEnv });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.includes("private@example.invalid"), false);
  assert.equal(result.stdout.includes("b".repeat(64)), false);
  assert.match(result.stdout, /configured-not-verified/);
});
