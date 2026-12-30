
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryCoordinatedOutbox
} from "./database-restore-recovery-coordinated-outbox.js/database-restore-recovery-coordinated-outbox.js";

import {
  DatabaseRestoreRecoveryNotificationRecovery
} from "./database-restore-recovery-notification-recovery.js/database-restore-recovery-notification-recovery.js";

test("recovery requires authorization and preserves review state", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-stage-11-")
  );

  try {
    const records = [
      {
        id: "notification-old",
        status: "processing",
        updatedAt: Date.now() - 120_000
      }
    ];

    const outbox = {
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

    const coordinated =
      new DatabaseRestoreRecoveryCoordinatedOutbox({
        outbox,
        lockFilePath: join(directory, "outbox.lock")
      });

    const recovery =
      new DatabaseRestoreRecoveryNotificationRecovery({
        coordinatedOutbox: coordinated
      });

    const result = recovery.recover({
      confirmed: true,
      minimumAgeMs: 60_000,
      operatorReference: "stage-11-review"
    });

    assert.equal(result.recovered, 1);
    assert.deepEqual(
      result.notificationIds,
      ["notification-old"]
    );
    assert.equal(records[0].status, "failed");
    assert.equal(
      result.operatorReference,
      "stage-11-review"
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
