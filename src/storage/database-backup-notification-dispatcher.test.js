
/*
 * BALABASE BACKUP NOTIFICATION DISPATCHER TESTS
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

import {
  DatabaseBackupNotificationRetryPolicy
} from "./database-backup-notification-retry-policy.js";

import {
  DatabaseBackupNotificationDispatcher
} from "./database-backup-notification-dispatcher.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-dispatcher-")
);

const filePath = join(directory, "queue.json");
let now = 1800000000000;

const queue = new DatabaseBackupNotificationQueue({
  filePath
});

const policy = new DatabaseBackupNotificationRetryPolicy({
  maxAttempts: 3,
  baseDelayMs: 1000,
  maxDelayMs: 4000
});

const alert = {
  type: "backup_health_critical",
  severity: "critical",
  message: "Backup health is critical.",
  healthStatus: "critical"
};

try {
  assert.throws(
    () => new DatabaseBackupNotificationRetryPolicy({
      maxAttempts: 0
    }),
    /maxAttempts/
  );

  assert.deepEqual(
    policy.evaluate({
      attempts: 0,
      now
    }),
    {
      retry: true,
      attempt: 1,
      delayMs: 1000,
      nextAttemptAt: now + 1000
    }
  );

  assert.deepEqual(
    policy.evaluate({
      attempts: 1,
      now
    }),
    {
      retry: true,
      attempt: 2,
      delayMs: 2000,
      nextAttemptAt: now + 2000
    }
  );

  assert.equal(
    policy.evaluate({
      attempts: 2,
      now
    }).retry,
    false
  );

  assert.throws(
    () => policy.evaluate({
      attempts: -1,
      now
    }),
    /attempts/
  );

  const first = queue.enqueue(alert, now);

  const successfulDispatcher =
    new DatabaseBackupNotificationDispatcher({
      queue,
      retryPolicy: policy,
      clock: () => now,
      channel: {
        async send(notification) {
          assert.equal(notification.type, alert.type);
        }
      }
    });

  const success = await successfulDispatcher.dispatchPending();

  assert.deepEqual(success, {
    processed: 1,
    delivered: 1,
    retried: 0,
    failed: 0
  });

  assert.equal(queue.get(first.id).status, "delivered");

  const second = queue.enqueue(alert, now);

  const failingDispatcher =
    new DatabaseBackupNotificationDispatcher({
      queue,
      retryPolicy: policy,
      clock: () => now,
      channel: {
        async send() {
          throw new Error("Temporary channel failure.");
        }
      }
    });

  const retryResult =
    await failingDispatcher.dispatchPending();

  assert.deepEqual(retryResult, {
    processed: 1,
    delivered: 0,
    retried: 1,
    failed: 0
  });

  assert.equal(queue.get(second.id).attempts, 1);
  assert.equal(queue.get(second.id).status, "pending");
  assert.equal(queue.get(second.id).nextAttemptAt, now + 1000);

  now += 1000;

  await failingDispatcher.dispatchPending();

  assert.equal(queue.get(second.id).attempts, 2);

  now += 2000;

  const finalResult =
    await failingDispatcher.dispatchPending();

  assert.deepEqual(finalResult, {
    processed: 1,
    delivered: 0,
    retried: 0,
    failed: 1
  });

  assert.equal(queue.get(second.id).status, "failed");
  assert.equal(queue.get(second.id).attempts, 3);

  const future = queue.enqueue(alert, now + 5000);

  const skipped =
    await failingDispatcher.dispatchPending();

  assert.equal(skipped.processed, 0);
  assert.equal(queue.get(future.id).status, "pending");

  console.log("PASS: notification dispatcher and retry policy tests");
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
