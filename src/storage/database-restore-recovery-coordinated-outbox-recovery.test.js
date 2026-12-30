
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryCoordinatedOutbox
} from "./database-restore-recovery-coordinated-outbox.js/database-restore-recovery-coordinated-outbox.js";

function makeOutbox(records) {
  return {
    records,

    enqueue() {},
    claim() {},
    markSent() {},
    retry() {},

    markFailed(id, error) {
      const record = records.find(item => item.id === id);

      record.status = "failed";
      record.error = error;

      return record;
    },

    list(options = {}) {
      return records.filter(
        record => record.status === options.status
      );
    }
  };
}

test("requires explicit recovery confirmation", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-recovery-")
  );

  try {
    const coordinated =
      new DatabaseRestoreRecoveryCoordinatedOutbox({
        outbox: makeOutbox([]),
        lockFilePath: join(directory, "outbox.lock")
      });

    assert.throws(
      () => coordinated.recoverAbandonedProcessing(),
      /Explicit confirmation/
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("marks old processing records failed without retrying them", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-recovery-")
  );

  try {
    const records = [
      {
        id: "old-1",
        status: "processing",
        updatedAt: Date.now() - 60_000
      },
      {
        id: "new-1",
        status: "processing",
        updatedAt: Date.now()
      }
    ];

    let retryCalls = 0;

    const outbox = makeOutbox(records);

    outbox.retry = () => {
      retryCalls += 1;
    };

    const coordinated =
      new DatabaseRestoreRecoveryCoordinatedOutbox({
        outbox,
        lockFilePath: join(directory, "outbox.lock")
      });

    const result = coordinated.recoverAbandonedProcessing({
      confirmed: true,
      minimumAgeMs: 30_000,
      operatorReference: "operator-review-001"
    });

    assert.equal(result.examined, 2);
    assert.equal(result.recovered, 1);
    assert.deepEqual(result.notificationIds, ["old-1"]);
    assert.equal(records[0].status, "failed");
    assert.equal(records[1].status, "processing");
    assert.equal(retryCalls, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
