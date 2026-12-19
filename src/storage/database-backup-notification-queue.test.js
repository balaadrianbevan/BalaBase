
/*
 * BALABASE BACKUP NOTIFICATION QUEUE TESTS
 * Version: 1.1.1
 *
 * Tests persistence, validation, retry scheduling,
 * delivery, failure tracking and queue capacity.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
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

const filePath = join(directory, "queue.json");

const queue = new DatabaseBackupNotificationQueue({
  filePath,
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
  // Validate constructor and notification input.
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

  // Create the first notification.
  const first = queue.enqueue(alert, now);

  assert.equal(first.status, "pending");
  assert.equal(first.attempts, 0);
  assert.equal(queue.get(first.id).id, first.id);

  // Reopen while preserving the configured queue capacity.
  const reopened = new DatabaseBackupNotificationQueue({
    filePath,
    maxEntries: 2
  });

  assert.equal(reopened.list().length, 1);

  // Verify retry scheduling.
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
  assert.equal(retried.status, "pending");

  assert.equal(
    reopened.list({ status: "pending" }).length,
    1
  );

  // Retry timestamps cannot be in the past.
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

  // Verify successful delivery.
  const delivered = reopened.markDelivered(
    first.id,
    now + 2000
  );

  assert.equal(delivered.status, "delivered");

  assert.throws(
    () => reopened.markDelivered(
      first.id,
      now + 3000
    ),
    /Only pending/
  );

  // Verify bounded queue capacity.
  const second = reopened.enqueue(
    alert,
    now + 4000
  );

  const third = reopened.enqueue(
    alert,
    now + 5000
  );

  assert.equal(reopened.list().length, 2);

  // The oldest completed entry is removed first.
  assert.equal(reopened.get(first.id), null);
  assert.equal(reopened.get(second.id).status, "pending");
  assert.equal(reopened.get(third.id).status, "pending");

  // Verify permanent failure tracking.
  const failed = reopened.markFailed(
    third.id,
    "Delivery permanently failed.",
    now + 6000
  );

  assert.equal(failed.status, "failed");
  assert.equal(failed.attempts, 1);
  assert.equal(
    failed.lastError,
    "Delivery permanently failed."
  );

  assert.equal(
    reopened.list({ status: "failed" }).length,
    1
  );

  assert.equal(
    reopened.list({ status: "pending" }).length,
    1
  );

  // Verify completed-entry eviction when capacity is reached.
  const fourth = reopened.enqueue(
    alert,
    now + 7000
  );

  assert.equal(reopened.list().length, 2);

  // The failed third entry is the oldest completed entry.
  assert.equal(reopened.get(third.id), null);

  // Pending entries must be preserved.
  assert.equal(
    reopened.get(second.id).status,
    "pending"
  );

  assert.equal(
    reopened.get(fourth.id).status,
    "pending"
  );

  console.log("PASS: notification queue tests");

} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
