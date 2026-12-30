import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const spec = JSON.parse(await readFile(new URL("../../docs/openapi-v1.json", import.meta.url), "utf8"));
test("publishes a valid OpenAPI 3.1 versioned contract", () => {
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.servers[0].url, "/api/v1");
  assert.ok(spec.paths["/projects/{projectId}/api-keys"].post);
  assert.ok(spec.paths["/database/projects/{projectId}/collections"].get);
  assert.ok(spec.paths["/storage/projects/{projectId}/files"].post);
  assert.ok(spec.paths["/realtime/projects/{projectId}/events"].get);
});
test("separates cookie-only key management from scoped bearer operations", () => {
  const keyCreate = spec.paths["/projects/{projectId}/api-keys"].post;
  assert.deepEqual(keyCreate.security, [{ cookieAuth: [] }]);
  const databaseRead = spec.paths["/database/projects/{projectId}/collections"].get;
  assert.deepEqual(databaseRead.security, [{ cookieAuth: [] }, { bearerApiKey: [] }]);
  assert.equal(databaseRead["x-required-scope"], "database:read");
  const realtimePublish = spec.paths["/realtime/projects/{projectId}/events"].post;
  assert.deepEqual(realtimePublish.security, [{ cookieAuth: [] }, { bearerApiKey: [] }]);
  assert.equal(realtimePublish["x-required-scope"], "realtime:publish");
});
