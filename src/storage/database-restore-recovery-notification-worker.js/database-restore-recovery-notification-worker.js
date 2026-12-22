
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION WORKER
 * Version: 1.1.0
 *
 * Durable notification delivery with explicit handling
 * of uncertain provider and persistence outcomes.
 *
 * Delivery is at-least-once. Provider-side idempotency
 * should be used wherever supported.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  createNotificationIdempotencyMetadata
} from "./database-restore-recovery-notification-idempotency.js";

function errorMessage(error) {
  return (
    error instanceof Error
      ? error.message
      : String(error ?? "Unknown notification error")
  ).slice(0, 2000);
}

export class DatabaseRestoreRecoveryNotificationWorker {
  constructor(options = {}) {
    const {
      outbox,
      notifier,
      auditStore = null,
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

    if (
      auditStore !== null &&
      typeof auditStore.append !== "function"
    ) {
      throw new TypeError("auditStore must provide append()");
    }

    this.outbox = outbox;
    this.notifier = notifier;
    this.auditStore = auditStore;
    this.maxPerRun = maxPerRun;
  }

  appendAudit(eventType, notification, outcome, details = {}) {
    if (!this.auditStore) {
      return { recorded: false, reason: "audit-disabled" };
    }

    try {
      this.auditStore.append({
        eventType,
        operationId: notification.id,
        outcome,
        evidenceReference: notification.dedupeKey,
        details
      });

      return { recorded: true };
    } catch (error) {
      return {
        recorded: false,
        error: errorMessage(error)
      };
    }
  }

  async runOnce() {
    const pending = this.outbox.list({
      status: "pending",
      limit: this.maxPerRun
    });

    if (!Array.isArray(pending)) {
      throw new TypeError("Outbox list must return an array");
    }

    const results = [];

    for (const candidate of pending) {
      if (!candidate || typeof candidate.id !== "string") {
        results.push({
          id: null,
          status: "invalid-candidate"
        });
        continue;
      }

      let claim;

      try {
        claim = this.outbox.claim(candidate.id);
      } catch (error) {
        results.push({
          id: candidate.id,
          status: "claim-error",
          error: errorMessage(error)
        });
        continue;
      }

      if (!claim || claim.claimed !== true) {
        results.push({
          id: candidate.id,
          status: "skipped"
        });
        continue;
      }

      const notification = claim.notification;

      if (
        !notification ||
        typeof notification.id !== "string" ||
        typeof notification.dedupeKey !== "string"
      ) {
        results.push({
          id: candidate.id,
          status: "invalid-claim"
        });
        continue;
      }

      const metadata = createNotificationIdempotencyMetadata(
        notification
      );

      try {
        await this.notifier.notify(
          notification.payload,
          {
            ...metadata,
            type: notification.type,
            attempt: notification.attempts
          }
        );
      } catch (error) {
        const message = errorMessage(error);

        try {
          this.outbox.markFailed(notification.id, message);

          const audit = this.appendAudit(
            "notification.delivery",
            notification,
            "provider-failed",
            { error: message }
          );

          results.push({
            id: notification.id,
            status: "failed",
            error: message,
            audit
          });
        } catch (persistenceError) {
          results.push({
            id: notification.id,
            status: "failure-persistence-error",
            providerError: message,
            persistenceError: errorMessage(persistenceError)
          });
        }

        continue;
      }

      /*
       * The provider has returned successfully.
       * If acknowledgement fails, do not mark the record
       * failed: the provider may already have delivered it.
       */
      try {
        this.outbox.markSent(notification.id);
      } catch (error) {
        results.push({
          id: notification.id,
          status: "delivery-acknowledgement-uncertain",
          error: errorMessage(error)
        });
        continue;
      }

      const audit = this.appendAudit(
        "notification.delivery",
        notification,
        "sent",
        {
          attempt: notification.attempts,
          dedupeKey: notification.dedupeKey
        }
      );

      results.push({
        id: notification.id,
        status: "sent",
        audit
      });
    }

    return {
      examined: pending.length,
      sent: results.filter(item => item.status === "sent").length,
      failed: results.filter(item => item.status === "failed").length,
      skipped: results.filter(item => item.status === "skipped").length,
      uncertain: results.filter(
        item =>
          item.status === "delivery-acknowledgement-uncertain" ||
          item.status === "failure-persistence-error"
      ).length,
      results
    };
  }
}
