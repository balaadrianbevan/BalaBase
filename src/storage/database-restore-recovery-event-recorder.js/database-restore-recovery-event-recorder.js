
/*
 * BALABASE DATABASE RESTORE RECOVERY EVENT RECORDER
 * Version: 1.0.0
 *
 * Records structured recovery events in the audit store.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const ALLOWED_EVENTS = new Set([
  "recovery-health-degraded",
  "recovery-health-restored",
  "restore-verification-failed",
  "restore-reconciliation-completed",
  "restore-reconciliation-rejected"
]);

export class DatabaseRestoreRecoveryEventRecorder {
  constructor(options = {}) {
    if (
      !options.auditStore ||
      typeof options.auditStore.append !== "function"
    ) {
      throw new TypeError("Valid auditStore is required");
    }

    this.auditStore = options.auditStore;
  }

  record(options = {}) {
    const {
      eventType,
      operationId,
      outcome,
      evidenceReference = null,
      details = {}
    } = options;

    if (!ALLOWED_EVENTS.has(eventType)) {
      throw new Error("Unsupported recovery event type");
    }

    if (
      typeof operationId !== "string" ||
      operationId.trim() === ""
    ) {
      throw new TypeError("operationId is required");
    }

    if (
      typeof outcome !== "string" ||
      outcome.trim() === ""
    ) {
      throw new TypeError("outcome is required");
    }

    if (
      !details ||
      typeof details !== "object" ||
      Array.isArray(details)
    ) {
      throw new TypeError("details must be an object");
    }

    return this.auditStore.append({
      eventType,
      operationId,
      outcome,
      evidenceReference,
      details
    });
  }
}
