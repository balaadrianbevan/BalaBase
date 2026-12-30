import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyR2BucketLock } from "./r2-bucket-lock-verifier.js";

const env = {
  BALABASE_R2_ACCOUNT_ID: "a".repeat(32),
  BALABASE_R2_BUCKET: "balabase-audit",
  BALABASE_CLOUDFLARE_READ_TOKEN: "never-print-this"
};
const response = rules => ({ ok: true, json: async () => ({ success: true, result: { rules } }) });
const rule = (overrides = {}) => ({
  id: "retention",
  enabled: true,
  prefix: "security-audit/",
  condition: { type: "Indefinite" },
  ...overrides
});

test("verifies an enabled indefinite rule covering the audit prefix", async () => {
  let called;
  const result = await verifyR2BucketLock({
    env,
    fetchImpl: async (url, options) => { called = { url, options }; return response([rule()]); }
  });
  assert.equal(result.status, "verified");
  assert.equal(result.matchingRuleCount, 1);
  assert.equal(called.options.method, "GET");
  assert.match(called.url, /\/lock$/);
  assert.equal(JSON.stringify(result).includes(env.BALABASE_CLOUDFLARE_READ_TOKEN), false);
});

test("rejects disabled, unrelated-prefix, and missing-retention rules", async () => {
  const result = await verifyR2BucketLock({
    env,
    fetchImpl: async () => response([
      rule({ enabled: false }),
      rule({ prefix: "other/" }),
      rule({ condition: undefined })
    ])
  });
  assert.equal(result.status, "unprotected");
});

test("accepts an enabled age retention rule with a positive duration", async () => {
  const result = await verifyR2BucketLock({
    env,
    fetchImpl: async () => response([rule({ condition: { type: "Age", maxAgeSeconds: 86400 } })])
  });
  assert.equal(result.status, "verified");
});

test("reports missing configuration without making a request", async () => {
  let called = false;
  const result = await verifyR2BucketLock({ env: {}, fetchImpl: async () => { called = true; } });
  assert.equal(result.status, "pending");
  assert.equal(called, false);
});

test("does not disclose provider errors or secrets", async () => {
  const result = await verifyR2BucketLock({
    env,
    fetchImpl: async () => { throw new Error("token never-print-this"); }
  });
  assert.equal(result.status, "unavailable");
  assert.equal(JSON.stringify(result).includes("never-print-this"), false);
});

test("rejects malformed account or bucket identifiers", async () => {
  const result = await verifyR2BucketLock({ env: { ...env, BALABASE_R2_BUCKET: "INVALID_BUCKET" } });
  assert.equal(result.status, "invalid");
});
