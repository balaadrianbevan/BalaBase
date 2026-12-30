
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryCoordinatedOutbox
} from "./database-restore-recovery-coordinated-outbox.js/database-restore-recovery-coordinated-outbox.js";

function createOutbox() {
  return {
    enqueue() {},
    claim() {},
    markSent() {},
    markFailed() {},
    retry() {},
    list() {
      return [];
    }
  };
}

test("releases the lock after a synchronous operation fails", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-outbox-error-")
  );

  try {
    const lockFilePath = join(directory, "outbox.lock");

    const coordinated =
      new DatabaseRestoreRecoveryCoordinatedOutbox({
        outbox: createOutbox(),
        lockFilePath
      });

    assert.throws(
      () => coordinated.withLock(() => {
        throw new Error("simulated-operation-failure");
      }),
      /simulated-operation-failure/
    );

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath: lockFilePath
    });

    assert.equal(lock.inspect().exists, false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js/database-restore-recovery-incident-lock.js";
