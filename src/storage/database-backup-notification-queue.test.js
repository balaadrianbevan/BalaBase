
/*
 * BALABASE BACKUP NOTIFICATION QUEUE TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseBackupNotificationQueue
} from "./database-backup-notification-queue.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-notification-")
);

const queue = new DatabaseBackupNotificationQueue({
  filePath: join(directory, "queue.json"),
  maxEntries: 2
});

const now = 1800000000000;

const alert = {
  type: "backup_health_critical",
  severity: "critical",
  message: "Backup health is critical.",
  healthStatus: "critical"
};

try {
  assert.throws(
    () => new DatabaseBackupNotificationQueue(),
    /filePath/
  );

  assert.throws(
    () => queue.enqueue({
      ...alert,
      severity: "invalid"
    }, now),
    /severity/
  );

  const first = queue.enqueue(alert, now);

  assert.equal(first.status, "pending");
  assert.equal(first.attempts, 0);
  assert.equal(queue.get(first.id).id, first.id);

  const reopened = new DatabaseBackupNotificationQueue({
    filePath: join(directory, "queue.json")
  });

  assert.equal(reopened.list().length, 1);

  const retried = reopened.scheduleRetry(
    first.id,
    {
      nextAttemptAt: now + 1000,
      error: "Temporary delivery failure."
    },
    now
  );

  assert.equal(retried.attempts, 1);
  assert.equal(retried.nextAttemptAt, now + 1000);

  assert.equal(
    reopened.list({ status: "pending" }).length,
    1
  );

  assert.throws(
    () => reopened.scheduleRetry(
      first.id,
      {
        nextAttemptAt: now - 1,
        error: "Invalid time."
      },
      now
    ),
    /earlier/
  );

  const delivered = reopened.markDelivered(
    first.id,
    now + 2000
  );

  assert.equal(delivered.status, "delivered");

  assert.throws(
    () => reopened.markDelivered(first.id, now + 3000),
    /Only pending/
  );

  const second = reopened.enqueue(alert, now + 4000);
  const third = reopened.enqueue(alert, now + 5000);

  assert.equal(reopened.list().length, 2);
  assert.equal(reopened.get(second.id), null);
  assert.equal(reopened.get(third.id).status, "pending");

  assert.throws(
    () => reopened.markFailed(
      third.id,
      "Failure.",
      now + 6000
    ),
    /Only pending/
  );

  assert.equal(
    reopened.list({ status: "pending" }).length,
    1
  );

  console.log("PASS: notification queue tests");
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
