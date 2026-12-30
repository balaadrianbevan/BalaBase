
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStorage
} from "../../src/storage/database-restore-recovery-authorization-replay-storage.js";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStore
} from "../../src/storage/database-restore-recovery-authorization-replay-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStorage
} from "../../src/storage/database-restore-recovery-authorization-revocation-storage.js";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStore
} from "../../src/storage/database-restore-recovery-authorization-revocation-store.js";

test("persistent replay and revocation storage work together", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-security-"));

  try {
    const replayStorage =
      new DatabaseRestoreRecoveryAuthorizationReplayStorage({
        filePath: join(directory, "replay.sqlite")
      });

    const revocationStorage =
      new DatabaseRestoreRecoveryAuthorizationRevocationStorage({
        filePath: join(directory, "revocations.sqlite")
      });

    const replayStore =
      new DatabaseRestoreRecoveryAuthorizationReplayStore({
        store: replayStorage
      });

    const revocationStore =
      new DatabaseRestoreRecoveryAuthorizationRevocationStore({
        store: revocationStorage
      });

    const expiry = Date.now() + 60000;

    await replayStore.claim("auth-persistent-1", {
      expiresAt: expiry,
      principalId: "user-1",
      action: "database.restore",
      resourceId: "database-1",
      projectId: "project-1",
      operatorReference: "operator-1"
    });

    await revocationStore.revoke("auth-persistent-1", {
      operatorReference: "security-test",
      reason: "Integration test"
    });

    await assert.rejects(
      revocationStore.assertNotRevoked("auth-persistent-1"),
      /revoked/
    );

    await assert.rejects(
      replayStore.claim("auth-persistent-1", {
        expiresAt: expiry,
        principalId: "user-1",
        action: "database.restore",
        resourceId: "database-1",
        projectId: "project-1",
        operatorReference: "operator-1"
      }),
      /replay detected/
    );

    replayStorage.close();
    revocationStorage.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});