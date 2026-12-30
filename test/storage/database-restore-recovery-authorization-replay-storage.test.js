
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStorage
} from "../../src/storage/database-restore-recovery-authorization-replay-storage.js";

test("accepts the first replay claim and rejects a duplicate", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-replay-"));

  try {
    const storage =
      new DatabaseRestoreRecoveryAuthorizationReplayStorage({
        databasePath: join(directory, "replay.sqlite")
      });

    const record = {
      claimedAt: Date.now(),
      expiresAt: Date.now() + 60000,
      principalId: "user-1",
      action: "database.restore",
      resourceId: "project-1",
      operatorReference: "operator-1"
    };

    assert.equal(
      storage.putIfAbsent("authorization-1", record),
      true
    );

    assert.equal(
      storage.putIfAbsent("authorization-1", record),
      false
    );

    storage.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("retains replay claims after reopening storage", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-replay-"));
  const filePath = join(directory, "replay.sqlite");

  try {
    const first =
      new DatabaseRestoreRecoveryAuthorizationReplayStorage({ filePath });

    assert.equal(
      first.putIfAbsent("authorization-2", {
        claimedAt: Date.now(),
        expiresAt: Date.now() + 60000,
        principalId: "user-1",
        action: "database.restore",
        resourceId: "project-1",
        operatorReference: "operator-1"
      }),
      true
    );

    first.close();

    const second =
      new DatabaseRestoreRecoveryAuthorizationReplayStorage({ filePath });

    assert.equal(
      second.putIfAbsent("authorization-2", {
        claimedAt: Date.now(),
        expiresAt: Date.now() + 60000,
        principalId: "user-1",
        action: "database.restore",
        resourceId: "project-1"
      }),
      false
    );

    second.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects expired replay records", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-replay-"));

  try {
    const storage =
      new DatabaseRestoreRecoveryAuthorizationReplayStorage({
        databasePath: join(directory, "replay.sqlite")
      });

    assert.throws(
      () => storage.putIfAbsent("expired", {
        claimedAt: Date.now() - 10000,
        expiresAt: Date.now() - 1000,
        principalId: "user-1",
        action: "database.restore",
        resourceId: "project-1"
      }),
      /expiration timestamp/
    );

    storage.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});