
/*
 * BALABASE BACKUP NOTIFICATION CHANNEL INTEGRATION TESTS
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

import {
  DatabaseBackupNotificationChannelRegistry
} from "./database-backup-notification-channel-registry.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-channel-integration-")
);

const filePath = join(directory, "queue.json");

const now = 1800000000000;

const queue = new DatabaseBackupNotificationQueue({
  filePath
});

const retryPolicy =
  new DatabaseBackupNotificationRetryPolicy({
    maxAttempts: 3,
    baseDelayMs: 1000,
    maxDelayMs: 4000
  });

const registry =
  new DatabaseBackupNotificationChannelRegistry();

const deliveredNotifications = [];

const alert = {
  type: "backup_health_critical",
  severity: "critical",
  message: "Backup health is critical.",
  healthStatus: "critical"
};

try {
  const channel = {
    async send(notification) {
      deliveredNotifications.push(notification);
      return true;
    }
  };

  registry.register("test-channel", channel);

  assert.equal(
    registry.get("test-channel"),
    channel
  );

  assert.equal(
    registry.get("missing-channel"),
    null
  );

  const queued = queue.enqueue(alert, now);

  const dispatcher =
    new DatabaseBackupNotificationDispatcher({
      queue,
      retryPolicy,
      channel: registry.get("test-channel"),
      clock: () => now
    });

  const result = await dispatcher.dispatchPending();

  assert.deepEqual(result, {
    processed: 1,
    delivered: 1,
    retried: 0,
    failed: 0
  });

  assert.equal(deliveredNotifications.length, 1);

  assert.deepEqual(
    deliveredNotifications[0],
    alert
  );

  assert.equal(
    queue.get(queued.id).status,
    "delivered"
  );

  assert.throws(
    () => new DatabaseBackupNotificationDispatcher({
      queue,
      retryPolicy,
      channel: registry.get("missing-channel"),
      clock: () => now
    }),
    /delivery channel/
  );

  assert.equal(
    registry.remove("test-channel"),
    true
  );

  assert.equal(
    registry.get("test-channel"),
    null
  );

  console.log(
    "PASS: notification channel integration tests"
  );
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
