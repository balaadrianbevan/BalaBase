import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TigrisRemoteRecoveryCoordinator } from "./tigris-remote-recovery-coordinator.js";
import { TigrisRemoteRecoveryWorkspaceManager } from "./tigris-remote-recovery-workspace-manager.js";

const request = () => ({
  snapshotId: "12345678-1234-1234-1234-123456789abc",
  databaseBackupKey: "database/file-metadata/backup.sqlite",
  databaseBackupSha256: "a".repeat(64)
});
const authorization = {
  authorizationId: "authorization-1",
  principalId: "operator-1",
  projectId: "project-1",
  consumed: true
};

function createHarness(serviceOverrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-coordinator-"));
  const workspaceManager = new TigrisRemoteRecoveryWorkspaceManager({
    rootDirectory: join(root, "restore-staging")
  });
  const calls = [];
  const restoreService = {
    async restoreDatabase(input) {
      calls.push(["database", input]);
      writeFileSync(input.destinationPath, "verified database");
      return {
        success: true,
        isolated: true,
        sha256: input.expectedSha256,
        sizeBytes: 18,
        integrityCheck: "ok",
        requiredTablesPresent: true,
        foreignKeyErrors: []
      };
    },
    async restoreFileSnapshot(input) {
      calls.push(["files", input]);
      mkdirSync(input.destinationPath, { mode: 0o700 });
      return {
        success: true,
        verified: true,
        isolated: true,
        databaseBackupKey: input.databaseBackupKey,
        databaseBackupSha256: input.databaseBackupSha256,
        fileCount: 1,
        totalBytes: 32
      };
    },
    ...serviceOverrides
  };
  return {
    root,
    workspaceManager,
    calls,
    coordinator: new TigrisRemoteRecoveryCoordinator({
      restoreService,
      workspaceManager
    })
  };
}

test("restores paired database and file snapshot in a generated isolated workspace", async () => {
  const h = createHarness();
  try {
    const result = await h.coordinator.restore({
      request: request(),
      authorization
    });
    assert.equal(result.success, true);
    assert.equal(result.isolated, true);
    assert.equal(result.cutoverPerformed, false);
    assert.match(result.restoreWorkspaceId, /^restore-[A-Za-z0-9_-]{6}$/);
    assert.deepEqual(h.calls.map(call => call[0]), ["database", "files"]);
    assert.deepEqual(h.calls[0][1].requiredTables, ["stored_files"]);
    assert.equal("destinationPath" in result.database, false);
    assert.equal(existsSync(join(h.workspaceManager.rootDirectory, result.restoreWorkspaceId)), true);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("cleans the generated workspace if paired file restoration fails", async () => {
  let databasePath;
  const h = createHarness({
    async restoreDatabase(input) {
      databasePath = input.destinationPath;
      writeFileSync(input.destinationPath, "verified database");
      return { success: true, isolated: true, sha256: input.expectedSha256 };
    },
    async restoreFileSnapshot() {
      throw new Error("file retrieval failed");
    }
  });
  try {
    await assert.rejects(
      h.coordinator.restore({ request: request(), authorization }),
      /file retrieval failed/
    );
    assert.equal(existsSync(databasePath), false);
    assert.equal(readdirSync(h.workspaceManager.rootDirectory).length, 0);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("rejects missing authorization before creating a workspace or contacting storage", async () => {
  const h = createHarness();
  try {
    await assert.rejects(
      h.coordinator.restore({ request: request() }),
      /consumed authorization decision/
    );
    assert.equal(h.calls.length, 0);
    assert.equal(readdirSync(h.workspaceManager.rootDirectory).length, 0);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("rejects an authorization that has not been consumed", async () => {
  const h = createHarness();
  try {
    await assert.rejects(
      h.coordinator.restore({
        request: request(),
        authorization: { ...authorization, consumed: false }
      }),
      /consumed authorization decision/
    );
    assert.equal(h.calls.length, 0);
    assert.equal(readdirSync(h.workspaceManager.rootDirectory).length, 0);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("rejects client-controlled destination paths before remote access", async () => {
  const h = createHarness();
  try {
    await assert.rejects(
      h.coordinator.restore({
        request: {
          ...request(),
          databaseDestinationPath: "/tmp/attacker.sqlite"
        },
        authorization
      }),
      /Unsupported remote recovery field/
    );
    assert.equal(h.calls.length, 0);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});
