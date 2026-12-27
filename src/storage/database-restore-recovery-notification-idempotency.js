
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION IDEMPOTENCY
 * Version: 1.0.0
 *
 * Builds stable provider idempotency metadata.
 *
 * This module does not claim exactly-once delivery.
 * The provider must support and honor idempotency keys.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

export function createNotificationIdempotencyKey(notification) {
  if (
    !notification ||
    typeof notification !== "object" ||
    typeof notification.dedupeKey !== "string" ||
    notification.dedupeKey.trim() === ""
  ) {
    throw new TypeError(
      "A notification with a dedupeKey is required"
    );
  }

  return createHash("sha256")
    .update(notification.dedupeKey, "utf8")
    .digest("hex");
}

export function createNotificationIdempotencyMetadata(notification) {
  if (
    !notification ||
    typeof notification.id !== "string" ||
    notification.id.trim() === ""
  ) {
    throw new TypeError("Notification ID is required");
  }

  return {
    id: notification.id,
    dedupeKey: notification.dedupeKey,
    idempotencyKey:
      createNotificationIdempotencyKey(notification)
  };
}
