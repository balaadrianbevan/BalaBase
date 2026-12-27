import { TigrisRemoteRecoveryCoordinator } from "../../../src/storage/tigris-remote-recovery-coordinator.js";
import { TigrisRemoteRecoveryWorkspaceManager } from "../../../src/storage/tigris-remote-recovery-workspace-manager.js";
import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreRuntimeComposition
} from "../../../src/storage/stage-17-runtime/restore-runtime-composition.js";

function createRuntime(overrides = {}) {
  const calls = {
    authorization: 0,
    restore: 0,
    audit: []
  };

  const runtime = RestoreRuntimeComposition.create({
    authorizationLifecycle: {
      authorize: async () => {
        calls.authorization += 1;

        return {
          authorizationId: "auth-1",
          consumed: true
        };
      }
    },

    restoreCoordinator: {
      restore: async () => {
        calls.restore += 1;
        return { restored: true };
      }
    },

    auditRecorder: {
      record: async (event) => {
        calls.audit.push(event);
        return true;
      }
    },

    healthChecks: [async () => true],
    ...overrides
  });

  return { runtime, calls };
}

test("starts runtime and executes authorized restore", async () => {
  const { runtime, calls } = createRuntime();

  await runtime.lifecycle.start();

  const result = await runtime.restore(
    {
      source: "trusted-server-context",
      principalId: "user-1",
      projectId: "project-1",
      action: "database.restore",
      operatorReference: "restore-test",
      securityContext: Object.freeze({ trusted: true }),
      resourceId: "database-1",
      operationId: "operation-1"
    },
    {
      backupPath: "/backups/example.sqlite",
      destinationPath: "/data/database.sqlite"
    }
  );

  assert.deepEqual(result, { restored: true });
  assert.equal(calls.authorization, 1);
  assert.equal(calls.restore, 1);
  assert.equal(calls.audit.length, 2);
});

test("does not execute restore when authorization fails", async () => {
  const { runtime, calls } = createRuntime({
    authorizationLifecycle: {
      authorize: async () => {
        throw new Error("Access denied");
      }
    }
  });

  await runtime.lifecycle.start();

  await assert.rejects(
    runtime.restore(
      {
        source: "trusted-server-context",
        principalId: "user-1",
        projectId: "project-1",
        action: "database.restore",
      operatorReference: "restore-test",
      securityContext: Object.freeze({ trusted: true }),
        resourceId: "database-1",
        operationId: "operation-2"
      },
      {}
    ),
    /Access denied/
  );

  assert.equal(calls.restore, 0);
});

test("does not execute restore before runtime startup", async () => {
  const { runtime, calls } = createRuntime();

  await assert.rejects(
    runtime.restore({}, {}),
    /runtime is not ready/
  );

  assert.equal(calls.restore, 0);
});

test("closes runtime resources during shutdown", async () => {
  let closed = false;

  const { runtime } = createRuntime({
    resources: [{
      close: async () => {
        closed = true;
      }
    }]
  });

  await runtime.lifecycle.start();
  await runtime.lifecycle.stop();

  assert.equal(closed, true);
  assert.equal(runtime.stateManager.snapshot().state, "stopped");
});

test("runs paired Tigris recovery through trusted authorization and immutable runtime audit", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "balabase-runtime-tigris-"));
  const calls = [];
  const workspaceManager = new TigrisRemoteRecoveryWorkspaceManager({
    rootDirectory: join(root, "restore-workspaces")
  });
  const coordinator = new TigrisRemoteRecoveryCoordinator({
    workspaceManager,
    restoreService: {
      async restoreDatabase(options) {
        calls.push("database");
        return {
          success: true,
          isolated: true,
          sha256: options.expectedSha256,
          sizeBytes: 18,
          integrityCheck: "ok",
          requiredTablesPresent: true,
          foreignKeyErrors: []
        };
      },
      async restoreFileSnapshot(options) {
        calls.push("files");
        return {
          success: true,
          verified: true,
          isolated: true,
          databaseBackupKey: options.databaseBackupKey,
          databaseBackupSha256: options.databaseBackupSha256,
          fileCount: 1,
          totalBytes: 32
        };
      }
    }
  });

  try {
    const { runtime, calls: runtimeCalls } = createRuntime({ restoreCoordinator: coordinator });
    await runtime.lifecycle.start();
    const result = await runtime.restore({
      source: "trusted-server-context",
      principalId: "operator-1",
      projectId: "project-1",
      action: "database.restore",
      operatorReference: "restore-test",
      securityContext: Object.freeze({ trusted: true }),
      resourceId: "file-metadata",
      operationId: "tigris-operation-1"
    }, {
      snapshotId: "12345678-1234-1234-1234-123456789abc",
      databaseBackupKey: "database/file-metadata/backup.sqlite",
      databaseBackupSha256: "a".repeat(64)
    });

    assert.equal(result.success, true);
    assert.equal(result.isolated, true);
    assert.equal(result.cutoverPerformed, false);
    assert.match(result.restoreWorkspaceId, /^restore-[A-Za-z0-9_-]{6}$/);
    assert.deepEqual(calls, ["database", "files"]);
    assert.equal(runtimeCalls.authorization, 1);
    assert.equal(runtimeCalls.audit.length, 2);
    assert.equal(
      workspaceManager.cleanup(result.restoreWorkspaceId),
      true
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
