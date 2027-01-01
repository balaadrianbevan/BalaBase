import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SQLiteProjectStore } from "./sqlite-project-store.js";
import { SQLiteApiKeyStore } from "./api-key-store.js";
import { BalaBaseApiKeyService } from "./api-key-service.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "balabase-api-key-service-"));
const dbPath = path.join(dir, "projects.sqlite");
const projects = new SQLiteProjectStore(dbPath);
const store = new SQLiteApiKeyStore(dbPath);
const project = projects.createProject({ name: "Service test", ownerUserId: "owner-1" });
let role = "owner";
const authorization = {
  async requireAccess(args) {
    assert.equal(args.projectId, project.id);
    assert.equal(args.permission, "api-key:manage");
    return { role, userId: "owner-1" };
  }
};
const service = new BalaBaseApiKeyService({ store, projectAuthorization: authorization });
const context = Object.freeze({ trusted: true });
try {
  const created = await service.create({
    securityContext: context, projectId: project.id,
    name: "test key", scopes: ["database:read", "storage:write", "functions:read", "functions:invoke", "ai:use"]
  });
  assert.match(created.token, /^bb_live_/);
  assert.equal(created.key.name, "test key");
  assert.equal(store.getByPrefix(created.key.tokenPrefix).token_hash.includes(created.token), false);
  assert.equal(created.token.length, 51);
  assert.equal(service.verify(created.token, { projectId: project.id, requiredScope: "database:read" }).projectId, project.id);

  const originalGetByPrefix = store.getByPrefix.bind(store);
  let malformedTokenLookups = 0;
  store.getByPrefix = prefix => {
    malformedTokenLookups += 1;
    return originalGetByPrefix(prefix);
  };
  for (const malformed of [
    "bb_live_",
    "bb_live_" + "A".repeat(42),
    "bb_live_" + "A".repeat(44),
    "bb_live_" + "A".repeat(42) + "!",
    "bb_live_" + "A".repeat(100000)
  ]) {
    assert.equal(service.verify(malformed, {
      projectId: project.id, requiredScope: "database:read"
    }), null);
  }
  assert.equal(malformedTokenLookups, 0,
    "malformed or oversized credentials must be rejected before storage lookup");
  store.getByPrefix = originalGetByPrefix;
  assert.equal(service.verify(created.token, { projectId: project.id, requiredScope: "database:write" }), null);
  for (const scope of ["functions:read", "functions:invoke", "ai:use"]) {
    assert.ok(service.verify(created.token, { projectId: project.id, requiredScope: scope }));
  }
  assert.equal(service.verify(created.token, { projectId: "another-project", requiredScope: "database:read" }), null);
  assert.equal((await service.list({ securityContext: context, projectId: project.id })).length, 1);
  role = "editor";
  await assert.rejects(() => service.list({ securityContext: context, projectId: project.id }), { code: "OWNER_REQUIRED" });
  role = "owner";
  await service.revoke({ securityContext: context, projectId: project.id, keyId: created.key.id });
  assert.equal(service.verify(created.token, { projectId: project.id, requiredScope: "database:read" }), null);
  await assert.rejects(() => service.create({
    securityContext: context, projectId: project.id, name: "bad",
    scopes: ["admin:all"]
  }), { code: "INVALID_API_KEY_SCOPES" });
  service.recordUsage({
    keyId: created.key.id, projectId: project.id,
    method: "GET", route: "/api/database/projects/project-1/collections?email=private@example.com&token=secret-value#fragment"
  });
  const usage = await service.usage({
    securityContext: context, projectId: project.id, keyId: created.key.id, since: 0, limit: 100
  });
  assert.equal(usage.length, 1);
  assert.equal(usage[0].request_count, 1);
  assert.equal(usage[0].method, "GET");
  assert.equal(usage[0].route, "/api/database/projects/:projectId/collections");
  for (const [route, expected] of [
    ["/api/auth/password-reset/very-secret-reset-token", "/api/auth/password-reset/:redacted"],
    ["/api/auth/verify-email/very-secret-verification-token", "/api/auth/verify-email/:redacted"],
    ["/api/users/person@example.com/profile", "/api/users/:redacted/profile"],
    ["/api/sessions/12345678901234567890123456789012", "/api/sessions/:redacted"]
  ]) {
    service.recordUsage({ keyId: created.key.id, projectId: project.id, method: "GET", route });
  }
  const redacted = await service.usage({
    securityContext: context, projectId: project.id, keyId: created.key.id, since: 0, limit: 100
  });
  for (const expected of [
    "/api/auth/password-reset/:redacted",
    "/api/auth/verify-email/:redacted",
    "/api/users/:redacted/profile",
    "/api/sessions/:redacted"
  ]) {
    assert.ok(redacted.some(row => row.route === expected), `expected redacted telemetry route: ${expected}`);
  }

  // Atomic key rotation: replacement retains least-privilege scopes and expiry.
  const rotationCreated = await service.create({
    securityContext: context, projectId: project.id, name: "rotation target",
    scopes: ["database:read", "realtime:subscribe"]
  });
  const rotationBefore = store.getById(rotationCreated.key.id, project.id);
  const rotated = await service.rotate({
    securityContext: context, projectId: project.id, keyId: rotationCreated.key.id
  });
  assert.notEqual(rotated.key.id, rotationCreated.key.id);
  assert.deepEqual(rotated.key.scopes, ["database:read", "realtime:subscribe"]);
  assert.equal(rotated.key.expiresAt, rotationBefore.expires_at);
  assert.equal(service.verify(rotationCreated.token, { projectId: project.id, requiredScope: "database:read" }), null);
  assert.deepEqual(service.verify(rotated.token, { projectId: project.id, requiredScope: "database:read" }).scopes, ["database:read", "realtime:subscribe"]);
  assert.ok(store.getById(rotationCreated.key.id, project.id).revoked_at);
  assert.equal(store.getById(rotated.key.id, project.id).token_hash.includes(rotated.token), false);
  await assert.rejects(
    () => service.rotate({ securityContext: context, projectId: project.id, keyId: rotationCreated.key.id }),
    error => error.code === "API_KEY_NOT_FOUND"
  );
  role = "member";
  await assert.rejects(
    () => service.rotate({ securityContext: context, projectId: project.id, keyId: rotated.key.id }),
    error => error.code === "OWNER_REQUIRED"
  );
  role = "owner";

  console.log("API key service tests passed.");
} finally {
  store.close();
  projects.close();
  rmSync(dir, { recursive: true, force: true });
}

