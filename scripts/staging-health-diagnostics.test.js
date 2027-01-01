import assert from "node:assert/strict";
import test from "node:test";
import {
  collectStagingReadiness,
  summarizeReadiness,
  validateDiagnosticsTarget
} from "./staging-health-diagnostics.js";

test("accepts only an HTTPS origin as the diagnostics target", () => {
  assert.equal(validateDiagnosticsTarget("https://balabase-staging.onrender.com"), "https://balabase-staging.onrender.com");
  assert.throws(() => validateDiagnosticsTarget("http://balabase-staging.onrender.com"), /HTTPS origin/);
  assert.throws(() => validateDiagnosticsTarget("https://user:pass@balabase-staging.onrender.com"), /HTTPS origin/);
  assert.throws(() => validateDiagnosticsTarget("https://balabase-staging.onrender.com/health"), /HTTPS origin/);
});

test("summarizes only allow-listed readiness fields and excludes sensitive details", () => {
  const summary = summarizeReadiness({
    service: "BalaBase",
    status: "degraded",
    readiness: {
      healthy: false,
      status: "degraded",
      services: [{
        name: "database",
        critical: true,
        healthy: false,
        status: "error",
        latencyMs: 7,
        error: "postgres://secret-user:secret-password@host/db",
        path: "/private/data/database.sqlite"
      }]
    },
    secret: "must-not-be-copied"
  });
  const serialized = JSON.stringify(summary);
  assert.deepEqual(summary.unhealthyCriticalServices, ["database"]);
  assert.equal(summary.services[0].latencyMs, 7);
  assert.equal(serialized.includes("secret-password"), false);
  assert.equal(serialized.includes("/private/data"), false);
  assert.equal(serialized.includes("must-not-be-copied"), false);
});

test("collects degraded HTTP 503 readiness without treating it as transport failure", async () => {
  const result = await collectStagingReadiness("https://balabase-staging.onrender.com", async () =>
    new Response(JSON.stringify({
      service: "BalaBase",
      status: "degraded",
      readiness: {
        healthy: false,
        status: "degraded",
        services: [{ name: "database", critical: true, healthy: false, status: "timeout", latencyMs: 1500 }]
      }
    }), { status: 503, headers: { "content-type": "application/json" } })
  );
  assert.equal(result.reachable, true);
  assert.equal(result.httpStatus, 503);
  assert.deepEqual(result.readiness.unhealthyCriticalServices, ["database"]);
});

test("returns a safe unreachable result when the health endpoint cannot be reached", async () => {
  const result = await collectStagingReadiness("https://balabase-staging.onrender.com", async () => {
    throw new Error("secret network details");
  });
  assert.deepEqual(result, {
    reachable: false,
    httpStatus: null,
    diagnostic: "health_endpoint_unreachable"
  });
});


test("summarizes only allow-listed function worker state and counters", () => {
  const summary = summarizeReadiness({
    service: "BalaBase",
    status: "operational",
    readiness: { healthy: true, status: "ready", services: [] },
    runtime: {
      compute: {
        worker: {
          running: true,
          registeredFunctions: ["platform.health-check", "invalid function", "platform.ai-provider-status"],
          claimed: 4, succeeded: 3, retried: 1, failed: 0,
          secret: "must-not-be-copied"
        }
      }
    }
  });
  assert.equal(summary.computeWorker.running, true);
  assert.deepEqual(summary.computeWorker.registeredFunctions, [
    "platform.health-check", "platform.ai-provider-status"
  ]);
  assert.equal(summary.computeWorker.succeeded, 3);
  assert.equal(JSON.stringify(summary).includes("must-not-be-copied"), false);
});
