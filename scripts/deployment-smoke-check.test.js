import test from "node:test";
import assert from "node:assert/strict";

import {
  runHealthSmokeCheck,
  validateSmokeTarget
} from "./deployment-smoke-check.js";

test("accepts HTTPS targets and local HTTP targets", () => {
  assert.equal(validateSmokeTarget("https://api.example.com"), "https://api.example.com");
  assert.equal(validateSmokeTarget("http://localhost:3000"), "http://localhost:3000");
});

test("rejects insecure remote targets and URL credentials", () => {
  assert.throws(() => validateSmokeTarget("http://api.example.com"), /HTTPS/);
  assert.throws(() => validateSmokeTarget("https://user:pass@api.example.com"), /credentials/);
});

test("passes only when health endpoint reports operational", async () => {
  const result = await runHealthSmokeCheck("https://api.example.com", async url => {
    assert.equal(url, "https://api.example.com/health");

    return {
      status: 200,
      json: async () => ({
        success: true,
        service: "BalaBase",
        status: "operational"
      })
    };
  });

  assert.equal(result.passed, true);
  assert.equal(result.health, "operational");
});

test("rejects degraded health responses", async () => {
  await assert.rejects(
    runHealthSmokeCheck("https://api.example.com", async () => ({
      status: 503,
      json: async () => ({ success: false, service: "BalaBase", status: "degraded" })
    })),
    /HTTP 503/
  );
});

test("rejects HTTP 200 responses with an incomplete health payload", async () => {
  await assert.rejects(
    runHealthSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => ({ success: true, service: "BalaBase", status: "degraded" })
    })),
    /fully operational/
  );
});
