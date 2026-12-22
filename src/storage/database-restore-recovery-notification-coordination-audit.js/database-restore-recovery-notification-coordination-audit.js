
/*
 * BALABASE NOTIFICATION COORDINATION AUDIT
 * Version: 1.0.0
 *
 * Records worker coordination events using an injected
 * persistent audit store.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const ALLOWED_EVENTS = new Set([
  "worker.started",
  "worker.ownership-verified",
  "worker.heartbeat-updated",
  "worker.shutdown",
  "worker.interruption-detected",
  "worker.recovery-assessed",
  "worker.coordination-conflict"
]);

export class DatabaseRestoreRecoveryNotificationCoordinationAudit {
  constructor(options = {}) {
    const { auditStore } = options;

    if (!auditStore || typeof auditStore.append !== "function") {
      throw new TypeError("A valid auditStore is required");
    }

    this.auditStore = auditStore;
  }

  record(event = {}) {
    const {
      eventType,
      executionId = null,
      details = {}
    } = event;

    if (!ALLOWED_EVENTS.has(eventType)) {
      throw new TypeError("Unsupported coordination audit event");
    }

    if (
      executionId !== null &&
      typeof executionId !== "string"
    ) {
      throw new TypeError("executionId must be a string or null");
    }

    if (
      !details ||
      typeof details !== "object" ||
      Array.isArray(details)
    ) {
      throw new TypeError("details must be an object");
    }

    const record = {
      eventType,
      operationId: executionId,
      outcome: "observed",
      evidenceReference: executionId,
      details: {
        ...details,
        recordedAt: Date.now()
      }
    };

    this.auditStore.append(record);

    return {
      recorded: true,
      eventType,
      executionId
    };
  }
}
