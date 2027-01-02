import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SQLiteProjectStore } from "./sqlite-project-store.js";
import { SQLiteApiKeyStore } from "./api-key-store.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "balabase-api-key-"));
const dbPath = path.join(dir, "projects.sqlite");
const projects = new SQLiteProjectStore(dbPath);
const keys = new SQLiteApiKeyStore(dbPath);
try {
  const project = projects.createProject({ name: "API key test", ownerUserId: "owner-1" });
  const createdAt = Date.now();
  const created = keys.create({
    id: "key-1", projectId: project.id, name: "integration",
    tokenPrefix: "bb_live_prefix", tokenHash: "a".repeat(64),
    scopes: ["database:read"], createdAt, expiresAt: null
  });
  assert.equal(created.id, "key-1");
  assert.equal(keys.getByPrefix("bb_live_prefix").token_hash, "a".repeat(64));
  assert.deepEqual(keys.listForProject(project.id)[0].scopes, ["database:read"]);
  const usageIndex = keys.db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?"
  ).get("idx_project_api_key_usage_project_key_time");
  assert.equal(usageIndex?.name, "idx_project_api_key_usage_project_key_time");

  keys.recordUsage({
    id: "old-usage", keyId: "key-1", projectId: project.id,
    method: "GET", route: "/api/projects", createdAt: Date.now() - 91 * 86400000
  });
  keys.recordUsage({
    id: "recent-usage", keyId: "key-1", projectId: project.id,
    method: "GET", route: "/api/projects", createdAt: Date.now()
  });
  const usage = keys.getUsageSummary(project.id, "key-1", 0);
  assert.equal(usage.length, 1);
  assert.equal(usage[0].request_count, 1);
  assert.equal(keys.getUsageSummary(project.id, "key-1", 0, 1).length, 1);
  assert.throws(() => keys.getUsageSummary(project.id, "key-1", 0, 501), { code: "INVALID_API_USAGE_QUERY" });

  assert.equal(keys.revoke("key-1", project.id), true);
  assert.equal(keys.revoke("key-1", project.id), false);
  assert.equal(keys.checkConnection(), true);
  assert.equal(keys.db.prepare("PRAGMA synchronous").get().synchronous, 2);
  assert.equal(keys.db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  assert.equal(keys.db.prepare("PRAGMA wal_autocheckpoint").get().wal_autocheckpoint, 1000);
  assert.equal(Object.values(keys.db.prepare("PRAGMA quick_check(1)").get())[0], "ok");

  const rotationProject = projects.createProject({ name: "Atomic rotation", ownerUserId: "owner-1" });
  const oldCreatedAt = Date.now();
  keys.create({
    id: "old-key", projectId: rotationProject.id, name: "old",
    tokenPrefix: "bb_live_oldpref", tokenHash: "c".repeat(64),
    scopes: ["database:read"], createdAt: oldCreatedAt
  });
  const rotationTime = Date.now();
  const rotatedRecord = keys.rotate({
    oldKeyId: "old-key", projectId: rotationProject.id, now: rotationTime,
    record: {
      id: "new-key", projectId: rotationProject.id, name: "old",
      tokenPrefix: "bb_live_newpref", tokenHash: "d".repeat(64),
      scopes: ["database:read"], createdAt: rotationTime
    }
  });
  assert.equal(rotatedRecord.id, "new-key");
  assert.ok(keys.getById("old-key", rotationProject.id).revoked_at);
  assert.equal(keys.getByPrefix("bb_live_newpref").id, "new-key");
  const failedRotationTime = Date.now();
  assert.equal(keys.rotate({
    oldKeyId: "old-key", projectId: rotationProject.id, now: failedRotationTime,
    record: {
      id: "second-new", projectId: rotationProject.id, name: "old",
      tokenPrefix: "bb_live_secondpre", tokenHash: "e".repeat(64),
      scopes: ["database:read"], createdAt: failedRotationTime
    }
  }), null);
  assert.equal(keys.getById("second-new", rotationProject.id), null);

  projects.deleteProject(project.id, "owner-1");
  assert.equal(keys.getByPrefix("bb_live_prefix"), null);
  assert.throws(() => keys.create({
    id: "bad", projectId: "missing", name: "bad", tokenPrefix: "bad",
    tokenHash: "b".repeat(64), scopes: [], createdAt
  }));
  console.log("API key store tests passed.");
} finally {
  keys.close();
  projects.close();
  rmSync(dir, { recursive: true, force: true });
}
