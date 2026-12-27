import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlatformDatabaseRestoreCoordinator } from "./platform-database-restore-coordinator.js";
import { TigrisRemoteRecoveryWorkspaceManager } from "./tigris-remote-recovery-workspace-manager.js";

const snapshotId = "12345678-1234-1234-1234-123456789abc";
const sha = "a".repeat(64);
const targets = [
  { id: "core", requiredTables: ["database_collections", "database_records"] },
  { id: "users", requiredTables: ["users"] },
  { id: "file-metadata", requiredTables: ["stored_files"] }
];
const databaseBackups = targets.map(t => ({ targetId: t.id, key: `database/${t.id}/backup.sqlite`, sha256: sha }));
const authorization = {
  authorizationId: "authorization-1",
  principalId: "operator-1",
  action: "platform.database.restore",
  projectId: null,
  resourceId: "platform:all-registered-databases:" + snapshotId,
  operatorReference: "incident-2026-003",
  confirmation: "RESTORE_ALL_DATABASES",
  consumed: true
};
function harness(overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "balabase-platform-recovery-"));
  const workspaceManager = new TigrisRemoteRecoveryWorkspaceManager({ rootDirectory: join(root, "workspaces") });
  const calls = [];
  const restoreService = {
    async restoreDatabase(input) {
      calls.push(["database", input.key]);
      writeFileSync(input.destinationPath, "restored");
      return { success: true, isolated: true, sha256: input.expectedSha256, sizeBytes: 8, integrityCheck: "ok", requiredTablesPresent: true, foreignKeyErrors: [] };
    },
    async restoreFileSnapshot(input) {
      calls.push(["files", input.databaseBackupKey]);
      mkdirSync(input.destinationPath, { mode: 0o700 });
      return { success: true, verified: true, isolated: true, databaseBackupKey: input.databaseBackupKey, databaseBackupSha256: input.databaseBackupSha256, fileCount: 2, totalBytes: 10 };
    },
    ...overrides
  };
  return { root, workspaceManager, calls, coordinator: new PlatformDatabaseRestoreCoordinator({ restoreService, workspaceManager, targets }) };
}
test("restores every registered database and its paired files in an isolated workspace", async () => {
  const h = harness();
  try {
    const result = await h.coordinator.restore({ request: { snapshotId, databaseBackups }, authorization });
    assert.equal(result.success, true);
    assert.equal(result.cutoverPerformed, false);
    assert.deepEqual(Object.keys(result.databases), ["core", "users", "file-metadata"]);
    assert.deepEqual(h.calls.map(c => c[0]), ["database", "database", "database", "files"]);
    assert.equal(result.files.verified, true);
    assert.equal(existsSync(join(h.workspaceManager.rootDirectory, result.restoreWorkspaceId)), true);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("rejects missing, duplicate, unknown and malformed backup descriptors before remote access", async () => {
  const h = harness();
  try {
    for (const backups of [
      databaseBackups.slice(0, 2),
      [...databaseBackups, databaseBackups[0]],
      [...databaseBackups, { targetId: "other", key: "database/other/x.sqlite", sha256: sha }],
      databaseBackups.map(b => b.targetId === "core" ? { ...b, key: "database/users/other.sqlite" } : b)
    ]) {
      await assert.rejects(h.coordinator.restore({ request: { snapshotId, databaseBackups: backups }, authorization }));
    }
    assert.equal(h.calls.length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("requires consumed platform authorization bound to the exact snapshot and no project", async () => {
  const h = harness();
  try {
    for (const bad of [
      { ...authorization, consumed: false },
      { ...authorization, projectId: "project-1" },
      { ...authorization, resourceId: "platform:all-registered-databases:other" },
      { ...authorization, confirmation: "yes" }
    ]) {
      await assert.rejects(h.coordinator.restore({ request: { snapshotId, databaseBackups }, authorization: bad }));
    }
    assert.equal(h.calls.length, 0);
    assert.equal(readdirSync(h.workspaceManager.rootDirectory).length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("removes the entire isolated workspace if any database or file restore fails", async () => {
  const h = harness({ async restoreDatabase(input) {
    if (input.key.includes("/users/")) throw new Error("database retrieval failed");
    writeFileSync(input.destinationPath, "partial");
    return { success: true, isolated: true, sha256: input.expectedSha256, sizeBytes: 8, integrityCheck: "ok", requiredTablesPresent: true, foreignKeyErrors: [] };
  }});
  try {
    await assert.rejects(h.coordinator.restore({ request: { snapshotId, databaseBackups }, authorization }), /database retrieval failed/);
    assert.equal(readdirSync(h.workspaceManager.rootDirectory).length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
test("rejects client-controlled destination paths", async () => {
  const h = harness();
  try {
    await assert.rejects(h.coordinator.restore({ request: { snapshotId, databaseBackups, destinationPath: "/tmp/unsafe" }, authorization }), /Unsupported platform recovery field/);
    assert.equal(h.calls.length, 0);
  } finally { rmSync(h.root, { recursive: true, force: true }); }
});
