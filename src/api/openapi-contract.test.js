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

test("documents atomic database transactions and project AI operations", () => {
  const transaction = spec.paths["/database/projects/{projectId}/transactions"].post;
  assert.deepEqual(transaction.security, [{ cookieAuth: [] }, { bearerApiKey: [] }]);
  assert.equal(transaction["x-required-scope"], "database:write");
  assert.equal(spec.components.schemas.DatabaseTransactionRequest.properties.operations.maxItems, 50);
  assert.ok(transaction.responses["503"]);
  const aiGenerate = spec.paths["/ai/projects/{projectId}/generate"].post;
  assert.equal(aiGenerate["x-required-scope"], "ai:use");
  assert.ok(spec.components.schemas.ApiKeyCreateRequest.properties.scopes.items.enum.includes("ai:use"));
  assert.equal(spec.paths["/ai/projects/{projectId}/usage"].get["x-required-scope"], "ai:use");
});


test("documents scoped function-job enqueue and listing operations", () => {
  const jobs = spec.paths["/functions/projects/{projectId}/jobs"];
  assert.equal(jobs.post["x-required-scope"], "functions:invoke");
  assert.equal(jobs.get["x-required-scope"], "functions:read");
  assert.deepEqual(jobs.post.security, [{ cookieAuth: [] }, { bearerApiKey: [] }]);
  assert.equal(spec.components.schemas.FunctionJobRequest.properties.maxAttempts.maximum, 10);
  assert.ok(spec.components.schemas.ApiKeyCreateRequest.properties.scopes.items.enum.includes("functions:invoke"));
});


test("documents project storage quota reporting with least-privilege scope", () => {
  const operation = spec.paths["/storage/projects/{projectId}/quota"].get;
  assert.equal(operation["x-required-scope"], "storage:read");
  assert.deepEqual(operation.security, [{ cookieAuth: [] }, { bearerApiKey: [] }]);
  assert.ok(spec.components.schemas.ProjectStorageQuota.required.includes("availableBytes"));
  assert.ok(spec.components.schemas.ProjectStorageQuota.required.includes("reservedBytes"));
});


test("documents project-scoped individual function job inspection", () => {
  const operation = spec.paths["/functions/projects/{projectId}/jobs/{jobId}"].get;
  assert.equal(operation["x-required-scope"], "functions:read");
  assert.deepEqual(operation.security, [{ cookieAuth: [] }, { bearerApiKey: [] }]);
  assert.equal(operation.parameters.length, 2);
  assert.ok(operation.responses["404"]);
});

test("documents the realtime Last-Event-ID replay cursor", () => {
  const operation = spec.paths["/realtime/projects/{projectId}/events"].get;
  const cursor = operation.parameters.find(parameter => parameter.name === "Last-Event-ID");
  assert.equal(cursor.in, "header");
  assert.equal(cursor.required, false);
  assert.equal(cursor.schema.format, "uuid");
  assert.equal(operation["x-required-scope"], "realtime:subscribe");
});


test("documents owner-only atomic API key rotation", () => {
  const rotate = spec.paths["/projects/{projectId}/api-keys/{keyId}/rotate"].post;
  assert.deepEqual(rotate.security, [{ cookieAuth: [] }]);
  assert.ok(rotate.responses["409"]);
  assert.match(rotate.description, /same transaction/);
});


test("documents project-free personal AI as authenticated account-scoped generation", () => {
  const personal = spec.paths["/ai/personal/generate"].post;
  assert.deepEqual(personal.security, [{ cookieAuth: [] }]);
  assert.equal(personal["x-account-scoped-quota"], true);
  assert.ok(personal.responses["401"]);
  assert.equal(personal.parameters, undefined);
  const requestSchema = personal.requestBody.content["application/json"].schema;
  assert.deepEqual(requestSchema.oneOf, [{ required: ["prompt"] }, { required: ["messages"] }]);
  assert.equal(requestSchema.properties.messages.maxItems, 12);
});
