import test from "node:test";
import assert from "node:assert/strict";
import { validateDeploymentEnvironment } from "./deployment-preflight.js";

const validEnvironment = {
  NODE_ENV: "production",
  BALABASE_ALLOWED_ORIGIN: "https://app.example.com",
  PORT: "3000",
  HOST: "127.0.0.1"
};

test("accepts a complete production environment", () => {
  assert.equal(validateDeploymentEnvironment(validEnvironment, "22.13.0").valid, true);
});

test("rejects a missing production origin", () => {
  const result = validateDeploymentEnvironment({ ...validEnvironment, BALABASE_ALLOWED_ORIGIN: "" });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("BALABASE_ALLOWED_ORIGIN")));
});

test("rejects insecure and path-qualified origins", () => {
  for (const origin of ["http://app.example.com", "https://app.example.com/path", "https://user:pass@app.example.com"]) {
    const result = validateDeploymentEnvironment({ ...validEnvironment, BALABASE_ALLOWED_ORIGIN: origin });
    assert.equal(result.valid, false, origin);
  }
});

test("rejects malformed ports and unsupported Node.js versions", () => {
  for (const PORT of ["70000", "3e3", "0xBB8", "3000.5"]) {
    const result = validateDeploymentEnvironment({ ...validEnvironment, PORT });
    assert.ok(result.errors.some(error => error.includes("PORT")), PORT);
  }
  const badRuntime = validateDeploymentEnvironment(validEnvironment, "20.12.0");
  assert.ok(badRuntime.errors.some(error => error.includes("Node.js")));
});

test("rejects partial shard migration configuration", () => {
  const result = validateDeploymentEnvironment({ ...validEnvironment, BALABASE_MIGRATION_SHARDS: "[]" });
  assert.ok(result.errors.some(error => error.includes("migration configuration is partial")));
});

test("rejects malformed, non-array, and empty shard configuration", () => {
  for (const BALABASE_MIGRATION_SHARDS of ["not-json", "{}", "[]"]) {
    const result = validateDeploymentEnvironment({
      ...validEnvironment,
      BALABASE_MIGRATION_SHARDS,
      BALABASE_MIGRATION_SOURCE_SHARD_ID: "primary"
    });
    assert.equal(result.valid, false, BALABASE_MIGRATION_SHARDS);
  }
});

test("rejects whitespace-only migration source IDs", () => {
  const result = validateDeploymentEnvironment({
    ...validEnvironment,
    BALABASE_MIGRATION_SHARDS: '[{"id":"primary"}]',
    BALABASE_MIGRATION_SOURCE_SHARD_ID: "   "
  });
  assert.ok(result.errors.some(error => error.includes("partial")));
});

test("rejects blank or whitespace-containing hosts", () => {
  for (const HOST of [" ", "bad host"]) {
    const result = validateDeploymentEnvironment({ ...validEnvironment, HOST });
    assert.ok(result.errors.some(error => error.includes("HOST")), HOST);
  }
});

test("rejects blank configured storage paths", () => {
  const result = validateDeploymentEnvironment({ ...validEnvironment, BALABASE_FILES_STORAGE_PATH: " " });
  assert.ok(result.errors.some(error => error.includes("BALABASE_FILES_STORAGE_PATH")));
});
