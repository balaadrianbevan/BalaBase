
/*
 * BALABASE BACKUP NOTIFICATION DISPATCHER
 * Version: 1.0.0
 *
 * Dispatches queued notifications through an injected
 * delivery channel with bounded retries.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseBackupNotificationDispatcher {
  constructor(options = {}) {
    if (
      !options.queue ||
      typeof options.queue.list !== "function" ||
      typeof options.queue.markDelivered !== "function" ||
      typeof options.queue.scheduleRetry !== "function" ||
      typeof options.queue.markFailed !== "function"
    ) {
      throw new TypeError("A valid notification queue is required.");
    }

    if (
      !options.channel ||
      typeof options.channel.send !== "function"
    ) {
      throw new TypeError("A valid delivery channel is required.");
    }

    if (
      !options.retryPolicy ||
      typeof options.retryPolicy.evaluate !== "function"
    ) {
      throw new TypeError("A valid retry policy is required.");
    }

    this.queue = options.queue;
    this.channel = options.channel;
    this.retryPolicy = options.retryPolicy;
    this.clock = options.clock ?? Date.now;
    this.running = false;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function.");
    }
  }

  async dispatchPending(options = {}) {
    if (this.running) {
      throw new Error("Notification dispatch is already running.");
    }

    const limit = options.limit ?? 20;

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1
    ) {
      throw new TypeError("limit must be a positive integer.");
    }

    const now = this.clock();

    if (!Number.isSafeInteger(now) || now < 0) {
      throw new TypeError("Clock returned an invalid timestamp.");
    }

    this.running = true;

    const summary = {
      processed: 0,
      delivered: 0,
      retried: 0,
      failed: 0
    };

    try {
      const pending = this.queue.list({
        status: "pending"
      });

      const due = pending
        .filter(item => item.nextAttemptAt <= now)
        .slice(0, limit);

      for (const item of due) {
        summary.processed++;

        try {
          await this.channel.send(item.notification);

          this.queue.markDelivered(item.id, this.clock());
          summary.delivered++;
        } catch (error) {
          const errorMessage =
            typeof error?.message === "string" &&
            error.message.trim()
              ? error.message.slice(0, 1000)
              : "Notification delivery failed.";

          const decision = this.retryPolicy.evaluate({
            attempts: item.attempts,
            now: this.clock(),
            error: errorMessage
          });

          if (decision.retry) {
            this.queue.scheduleRetry(
              item.id,
              {
                nextAttemptAt: decision.nextAttemptAt,
                error: errorMessage
              },
              this.clock()
            );

            summary.retried++;
          } else {
            this.queue.markFailed(
              item.id,
              errorMessage,
              this.clock()
            );

            summary.failed++;
          }
        }
      }

      return summary;
    } finally {
      this.running = false;
    }
  }
}
