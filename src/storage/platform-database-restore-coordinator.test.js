import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, existsSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlatformDatabaseRestoreCoordinator } from "./platform-database-restore-coordinator.js";
import { TigrisRemoteRecoveryWorkspaceManager } from "./tigris-remote-recovery-workspace-manager.js";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const targets = [
  { id: "core", requiredTables: ["database_collections", "database_records"] },
  { id: "users", requiredTables: ["users"] },
  { id: "file-metadata", requiredTables: ["stored_files"] }
];
function harness(options = {}) {
  const root = mkdtempSync(join(tmpdir(), "balabase-platform-recovery-"));
  const workspaceManager = new TigrisRemoteRecoveryWorkspaceManager({ rootDirectory: join(root, "workspaces") });
  const objects = new Map();
  const snapshotId = randomUUID(), backupSetId = randomUUID();
  const db = targets.map(t => ({ targetId: t.id, key: `database/${t.id}/backup.sqlite`, sha256: "a".repeat(64), manifestId: randomUUID(), createdAt: new Date().toISOString() }));
  const fileManifest = {
    version: 1, snapshotId, remoteDatabaseBackupKey: db[2].key, databaseBackupSha256: db[2].sha256,
    files: [], uploadedFiles: [], fileCount: 0, totalBytes: 0
  };
  const fileManifestBytes = Buffer.from(JSON.stringify(fileManifest));
  const fileManifestKey = "file-snapshots/" + snapshotId + "/snapshot-manifest.json";
  objects.set(fileManifestKey, fileManifestBytes);
  const manifest = {
    version: 1, backupSetId, createdAt: new Date().toISOString(),
    consistency: { mode: "sequential-coordinated", atomicSnapshot: false, startedAt: new Date().toISOString(), completedAt: new Date().toISOString() },
    targets: db,
    fileSnapshot: {
      snapshotId, manifestKey: fileManifestKey, manifestSha256: sha(fileManifestBytes),
      databaseBackupKey: db[2].key, databaseBackupSha256: db[2].sha256, fileCount: 0, totalBytes: 0
    }
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const backupSetKey = "backup-sets/" + backupSetId + "/manifest.json";
  objects.set(backupSetKey, manifestBytes);
  const backupSetSha256 = sha(manifestBytes);
  const calls = [];
  const objectStorage = {
    async getObject({ key }) {
      const body = objects.get(key);
      if (!body) throw new Error("missing remote object");
      return { key, body, sha256: sha(body) };
    }
  };
  const restoreService = {
    async restoreDatabase(input) {
      calls.push(["database", input.key]);
      writeFileSync(input.destinationPath, "restored");
      return { success: true, isolated: true, sha256: input.expectedSha256, sizeBytes: 8, integrityCheck: "ok", requiredTablesPresent: true, foreignKeyErrors: [] };
    },
    async restoreFileSnapshot(input) {
      calls.push(["files", input.databaseBackupKey]);
      mkdirSync(input.destinationPath, { mode: 0o700 });
      return { success: true, verified: true, isolated: true, databaseBackupKey: input.databaseBackupKey, databaseBackupSha256: input.databaseBackupSha256, fileCount: 0, totalBytes: 0 };
    },
    ...options.restoreService
  };
  const coordinator = new PlatformDatabaseRestoreCoordinator({ objectStorage, restoreService, workspaceManager, targets });
  const request = { backupSetId, backupSetSha256 };
  const authorization = {
    authorizationId: "authorization-1", principalId: "operator-1", action: "platform.database.restore",
    projectId: null, resourceId: "platform:all-registered-databases:" + backupSetId + ":" + backupSetSha256,
    operatorReference: "incident-2026-004", confirmation: "RESTORE_ALL_DATABASES", consumed: true
  };
  return { root, workspaceManager, objects, manifest, manifestBytes, backupSetKey, request, authorization, calls, coordinator };
}
test("restores every registered database from one verified set and its paired files", async () => {
  const h = harness();
  try {
    const result = await h.coordinator.restore({ request: h.request, authorization: h.authorization });
    assert.equal(result.success, true);
    assert.equal(result.cutoverPerformed, false);
    assert.equal(result.consistency.atomicSnapshot, false);
    assert.deepEqual(Object.keys(result.databases), ["core", "users", "file-metadata"]);
    assert.deepEqual(h.calls.map(c => c[0]), ["database", "database", "database", "files"]);
    assert.equal(result.files.verified, true);
    assert.equal(existsSync(join(h.workspaceManager.rootDirectory, result.restoreWorkspaceId)), true);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("rejects an unregistered or missing database target in the remote set manifest", async () => {
  const h = harness();
  try {
    h.manifest.targets.pop();
    const bytes = Buffer.from(JSON.stringify(h.manifest));
    h.objects.set(h.backupSetKey, bytes);
    h.request.backupSetSha256 = sha(bytes);
    h.authorization.resourceId = "platform:all-registered-databases:" + h.request.backupSetId + ":" + h.request.backupSetSha256;
    await assert.rejects(h.coordinator.restore({ request: h.request, authorization: h.authorization }), /target coverage/);
    assert.equal(h.calls.length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("requires consumed platform authorization bound to exact backup set", async () => {
  const h = harness();
  try {
    for (const bad of [
      { ...h.authorization, consumed: false },
      { ...h.authorization, projectId: "project-1" },
      { ...h.authorization, resourceId: "platform:all-registered-databases:other" },
      { ...h.authorization, confirmation: "yes" }
    ]) await assert.rejects(h.coordinator.restore({ request: h.request, authorization: bad }));
    assert.equal(h.calls.length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("cleans the generated workspace if any database restore fails", async () => {
  const h = harness({ restoreService: { async restoreDatabase(input) {
    if (input.key.includes("/users/")) throw new Error("database retrieval failed");
    writeFileSync(input.destinationPath, "partial");
    return { success: true, isolated: true, sha256: input.expectedSha256, sizeBytes: 8, integrityCheck: "ok", requiredTablesPresent: true, foreignKeyErrors: [] };
  }}});
  try {
    await assert.rejects(h.coordinator.restore({ request: h.request, authorization: h.authorization }), /database retrieval failed/);
    assert.equal(readdirSync(h.workspaceManager.rootDirectory).length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("rejects client-controlled destination paths", async () => {
  const h = harness();
  try {
    await assert.rejects(h.coordinator.restore({ request: { ...h.request, destinationPath: "/tmp/unsafe" }, authorization: h.authorization }), /Unsupported platform recovery field/);
    assert.equal(h.calls.length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
