import test from "node:test";
import assert from "node:assert/strict";
import { validateDeploymentManifest } from "./deployment-manifest-policy.js";

test("normalizes a valid deployment manifest", () => {
  assert.deepEqual(validateDeploymentManifest({
    service: "balabase-api", runtime: "nodejs22", region: "uganda-central"
  }), {
    service: "balabase-api", runtime: "nodejs22", region: "uganda-central",
    port: 3000, replicas: 1, healthPath: "/health"
  });
});

test("rejects unsupported fields, runtime and unsafe health paths", () => {
  const base = { service: "balabase-api", runtime: "nodejs22", region: "uganda-central" };
  assert.throws(() => validateDeploymentManifest({ ...base, secret: "value" }), /unsupported fields/);
  assert.throws(() => validateDeploymentManifest({ ...base, runtime: "custom-shell" }), /not supported/);
  assert.throws(() => validateDeploymentManifest({ ...base, healthPath: "/../admin" }), /health path/);
});
