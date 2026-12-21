
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION WORKER
 * Version: 1.0.0
 *
 * Delivers durable notifications from the recovery outbox.
 *
 * Features:
 * - Processes pending notifications
 * - Uses the durable outbox claim mechanism
 * - Supports injected notification providers
 * - Records delivery success and failure
 * - Supports bounded processing per run
 * - Preserves failed notifications for explicit retry
 *
 * Delivery is at-least-once. Provider-side idempotency
 * should be used where supported.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationWorker {
  constructor(options = {}) {
    const {
      outbox,
      notifier,
      maxPerRun = 25
    } = options;

    if (
      !outbox ||
      typeof outbox.list !== "function" ||
      typeof outbox.claim !== "function" ||
      typeof outbox.markSent !== "function" ||
      typeof outbox.markFailed !== "function"
    ) {
      throw new TypeError("A valid notification outbox is required");
    }

    if (
      !notifier ||
      typeof notifier.notify !== "function"
    ) {
      throw new TypeError("A notifier with notify() is required");
    }

    if (
      !Number.isInteger(maxPerRun) ||
      maxPerRun < 1
    ) {
      throw new RangeError("maxPerRun must be a positive integer");
    }

    this.outbox = outbox;
    this.notifier = notifier;
    this.maxPerRun = maxPerRun;
  }

  async runOnce() {
    const pending = this.outbox.list({
      status: "pending",
      limit: this.maxPerRun
    });

    const results = [];

    for (const candidate of pending) {
      const claim = this.outbox.claim(candidate.id);

      if (!claim.claimed) {
        results.push({
          id: candidate.id,
          status: "skipped"
        });

        continue;
      }

      const notification = claim.notification;

      try {
        await this.notifier.notify(
          notification.payload,
          {
            id: notification.id,
            dedupeKey: notification.dedupeKey,
            type: notification.type,
            attempt: notification.attempts
          }
        );

        this.outbox.markSent(notification.id);

        results.push({
          id: notification.id,
          status: "sent"
        });
      } catch (error) {
        this.outbox.markFailed(
          notification.id,
          error
        );

        results.push({
          id: notification.id,
          status: "failed",
          error: error instanceof Error
            ? error.message
            : String(error)
        });
      }
    }

    return {
      examined: pending.length,
      sent: results.filter(item => item.status === "sent").length,
      failed: results.filter(item => item.status === "failed").length,
      skipped: results.filter(item => item.status === "skipped").length,
      results
    };
  }
}
