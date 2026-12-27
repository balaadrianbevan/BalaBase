
/*
 * BALABASE DATABASE RESTORE RECOVERY ALERT OUTBOX NOTIFIER
 * Version: 1.0.0
 *
 * Adapts recovery alert notifications to the durable
 * notification outbox.
 *
 * The alert manager can use this class as its notifier.
 * Actual external delivery is performed by the notification
 * worker.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAlertOutboxNotifier {
  constructor(options = {}) {
    const { outbox } = options;

    if (
      !outbox ||
      typeof outbox.enqueue !== "function"
    ) {
      throw new TypeError(
        "A compatible notification outbox is required"
      );
    }

    this.outbox = outbox;
  }

  async notify(payload, metadata = {}) {
    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    ) {
      throw new TypeError("payload must be an object");
    }

    if (
      !metadata ||
      typeof metadata !== "object" ||
      Array.isArray(metadata)
    ) {
      throw new TypeError("metadata must be an object");
    }

    const dedupeKey =
      typeof metadata.dedupeKey === "string" &&
      metadata.dedupeKey.trim()
        ? metadata.dedupeKey
        : metadata.id;

    if (
      typeof dedupeKey !== "string" ||
      dedupeKey.trim().length === 0
    ) {
      throw new TypeError(
        "Notification metadata requires a deduplication key or ID"
      );
    }

    const type =
      typeof metadata.type === "string" &&
      metadata.type.trim()
        ? metadata.type
        : "recovery-alert";

    const result = this.outbox.enqueue({
      dedupeKey,
      type,
      payload: {
        ...payload,
        notificationMetadata: {
          id: metadata.id ?? null,
          type,
          attempt: metadata.attempt ?? null
        }
      }
    });

    return {
      queued: true,
      created: result.created,
      notificationId: result.notification.id,
      dedupeKey: result.notification.dedupeKey
    };
  }
}
