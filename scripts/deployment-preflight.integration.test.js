import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("./deployment-preflight.js", import.meta.url));

function runPreflight(overrides = {}) {
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    NODE_ENV: "production",
    BALABASE_ALLOWED_ORIGIN: "https://app.example.com",
    PORT: "3000",
    HOST: "127.0.0.1",
    ...overrides
  };
  return spawnSync(process.execPath, [scriptPath], { encoding: "utf8", env });
}

test("production preflight CLI succeeds with valid configuration", () => {
  const result = runPreflight();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /preflight passed/);
});

test("production preflight CLI fails closed for malformed migration JSON", () => {
  const result = runPreflight({
    BALABASE_MIGRATION_SHARDS: "not-json",
    BALABASE_MIGRATION_SOURCE_SHARD_ID: "primary"
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /must contain valid JSON/);
});
