import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TigrisRemoteRecoveryCoordinator } from "./tigris-remote-recovery-coordinator.js";

const request = root => ({
  snapshotId: "12345678-1234-1234-1234-123456789abc",
  databaseBackupKey: "database/file-metadata/backup.sqlite",
  databaseBackupSha256: "a".repeat(64),
  databaseDestinationPath: join(root, "metadata.sqlite"),
  fileDestinationPath: join(root, "files")
});
const authorization = {
  authorizationId: "authorization-1",
  principalId: "operator-1",
  projectId: "project-1"
};

test("restores the paired file metadata database and file snapshot without cutover", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-coordinator-"));
  const calls = [];
  const service = {
    async restoreDatabase(input) {
      calls.push(["database", input]);
      writeFileSync(input.destinationPath, "verified database");
      return { success: true, isolated: true, sha256: input.expectedSha256 };
    },
    async restoreFileSnapshot(input) {
      calls.push(["files", input]);
      return {
        success: true, verified: true, isolated: true,
        databaseBackupKey: input.databaseBackupKey,
        databaseBackupSha256: input.databaseBackupSha256
      };
    }
  };
  try {
    const coordinator = new TigrisRemoteRecoveryCoordinator({ restoreService: service });
    const result = await coordinator.restore({ request: request(root), authorization });
    assert.equal(result.success, true);
    assert.equal(result.isolated, true);
    assert.equal(result.cutoverPerformed, false);
    assert.deepEqual(calls.map(call => call[0]), ["database", "files"]);
    assert.deepEqual(calls[0][1].requiredTables, ["stored_files"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("removes the isolated database if paired file restoration fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-coordinator-"));
  const input = request(root);
  const service = {
    async restoreDatabase(options) {
      writeFileSync(options.destinationPath, "verified database");
      return { success: true, isolated: true, sha256: options.expectedSha256 };
    },
    async restoreFileSnapshot() { throw new Error("file retrieval failed"); }
  };
  try {
    const coordinator = new TigrisRemoteRecoveryCoordinator({ restoreService: service });
    await assert.rejects(coordinator.restore({ request: input, authorization }), /file retrieval failed/);
    assert.equal(existsSync(input.databaseDestinationPath), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects missing trusted authorization and overlapping destinations before remote access", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-coordinator-"));
  let calls = 0;
  const coordinator = new TigrisRemoteRecoveryCoordinator({
    restoreService: {
      async restoreDatabase() { calls += 1; },
      async restoreFileSnapshot() { calls += 1; }
    }
  });
  try {
    await assert.rejects(coordinator.restore({ request: request(root) }), /authorization ID/);
    const overlap = request(root);
    overlap.fileDestinationPath = join(root, "metadata.sqlite", "files");
    await assert.rejects(coordinator.restore({ request: overlap, authorization }), /non-overlapping/);
    assert.equal(calls, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
