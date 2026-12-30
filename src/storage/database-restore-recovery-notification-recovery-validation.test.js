
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryNotificationRecovery
} from "./database-restore-recovery-notification-recovery.js/database-restore-recovery-notification-recovery.js";

test("rejects a zero minimum processing age", () => {
  const recovery =
    new DatabaseRestoreRecoveryNotificationRecovery({
      coordinatedOutbox: {
        recoverAbandonedProcessing() {
          return { notificationIds: [] };
        }
      }
    });

  assert.throws(
    () => recovery.recover({
      confirmed: true,
      minimumAgeMs: 0,
      operatorReference: "review-001"
    }),
    /minimumAgeMs/
  );
});

test("rejects an invalid coordinated recovery result", () => {
  const recovery =
    new DatabaseRestoreRecoveryNotificationRecovery({
      coordinatedOutbox: {
        recoverAbandonedProcessing() {
          return {
            examined: 2,
            recovered: 2,
            notificationIds: null
          };
        }
      }
    });

  assert.throws(
    () => recovery.recover({
      confirmed: true,
      minimumAgeMs: 5000,
      operatorReference: "review-002"
    }),
    /invalid recovery result/
  );
});
