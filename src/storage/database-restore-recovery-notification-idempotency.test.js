
/*
 * BALABASE NOTIFICATION IDEMPOTENCY TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  createNotificationIdempotencyKey,
  createNotificationIdempotencyMetadata
} from "./database-restore-recovery-notification-idempotency.js";

const notification = {
  id: "notification-001",
  dedupeKey: "incident-001",
  type: "recovery-alert"
};

const first = createNotificationIdempotencyKey(notification);
const second = createNotificationIdempotencyKey(notification);

assert.equal(first, second);
assert.equal(first.length, 64);

assert.equal(
  createNotificationIdempotencyMetadata(notification).id,
  notification.id
);

assert.equal(
  createNotificationIdempotencyMetadata(notification).idempotencyKey,
  first
);

assert.throws(
  () => createNotificationIdempotencyKey({}),
  /dedupeKey is required/
);

assert.throws(
  () => createNotificationIdempotencyMetadata({ dedupeKey: "x" }),
  /Notification ID is required/
);

process.stdout.write("Passed: 5/5\n");
