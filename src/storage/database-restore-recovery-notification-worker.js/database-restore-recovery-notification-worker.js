
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION WORKER
 * Version: 1.2.0
 *
 * Durable notification delivery with execution tracking,
 * heartbeat support, metrics and explicit failure handling.
 *
 * Delivery remains at-least-once.
 * Uncertain deliveries are never automatically retried.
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
      executionStore = null,
      heartbeat = null,
      metrics = null,
      incidentReporter = null,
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

    if (!notifier || typeof notifier.notify !== "function") {
      throw new TypeError("A notifier with notify() is required");
    }

    if (!Number.isInteger(maxPerRun) || maxPerRun < 1) {
      throw new RangeError("maxPerRun must be a positive integer");
    }

    if (
      auditStore !== null &&
      typeof auditStore.append !== "function"
    ) {
      throw new TypeError("auditStore must provide append()");
    }

    if (
      executionStore !== null &&
      (
        typeof executionStore.start !== "function" ||
        typeof executionStore.finish !== "function"
      )
    ) {
      throw new TypeError("executionStore must provide start() and finish()");
    }

    if (
      heartbeat !== null &&
      typeof heartbeat.touch !== "function"
    ) {
      throw new TypeError("heartbeat must provide touch()");
    }

    if (
      metrics !== null &&
      typeof metrics.record !== "function"
    ) {
      throw new TypeError("metrics must provide record()");
    }

    this.outbox = outbox;
    this.notifier = notifier;
    this.auditStore = auditStore;
    this.executionStore = executionStore;
    this.heartbeat = heartbeat;
    this.metrics = metrics;
    this.incidentReporter = incidentReporter;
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

  recordMetric(event, details = {}) {
    if (!this.metrics) return;

    try {
      this.metrics.record(event, details);
    } catch {
      // Monitoring failure must not change delivery outcome.
    }
  }

  reportIncident(type, details = {}) {
    if (
      !this.incidentReporter ||
      typeof this.incidentReporter.record !== "function"
    ) {
      return;
    }

    try {
      this.incidentReporter.record({ type, details });
    } catch {
      // Incident reporting must not change delivery outcome.
    }
  }

  async runOnce() {
    const executionId = `notification-worker-${Date.now()}-${process.pid}`;
    const startedAt = Date.now();

    if (this.executionStore) {
      this.executionStore.start({
        executionId,
        startedAt,
        processId: process.pid
      });
    }

    const results = [];

    try {
      const pending = this.outbox.list({
        status: "pending",
        limit: this.maxPerRun
      });

      if (!Array.isArray(pending)) {
        throw new TypeError("Outbox list must return an array");
      }

      for (const candidate of pending) {
        if (this.heartbeat) {
          this.heartbeat.touch({
            executionId,
            timestamp: Date.now()
          });
        }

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
          this.recordMetric("claim-error");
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

            this.recordMetric("failed");
            this.reportIncident("notification-provider-failure", {
              notificationId: notification.id,
              error: message
            });
          } catch (persistenceError) {
            results.push({
              id: notification.id,
              status: "failure-persistence-error",
              providerError: message,
              persistenceError: errorMessage(persistenceError)
            });

            this.recordMetric("uncertain");
            this.reportIncident("notification-failure-persistence-error", {
              notificationId: notification.id
            });
          }

          continue;
        }

        try {
          this.outbox.markSent(notification.id);
        } catch (error) {
          results.push({
            id: notification.id,
            status: "delivery-acknowledgement-uncertain",
            error: errorMessage(error)
          });

          this.recordMetric("uncertain");
          this.reportIncident("notification-acknowledgement-uncertain", {
            notificationId: notification.id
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

        this.recordMetric("sent");
      }

      const summary = {
        executionId,
        examined: results.length,
        sent: results.filter(item => item.status === "sent").length,
        failed: results.filter(item => item.status === "failed").length,
        skipped: results.filter(item => item.status === "skipped").length,
        uncertain: results.filter(
          item =>
            item.status === "delivery-acknowledgement-uncertain" ||
            item.status === "failure-persistence-error"
        ).length,
        durationMs: Date.now() - startedAt,
        results
      };

      if (this.executionStore) {
        this.executionStore.finish({
          executionId,
          status: "completed",
          finishedAt: Date.now(),
          summary
        });
      }

      return summary;
    } catch (error) {
      if (this.executionStore) {
        this.executionStore.finish({
          executionId,
          status: "failed",
          finishedAt: Date.now(),
          error: errorMessage(error)
        });
      }

      throw error;
    }
  }
}
