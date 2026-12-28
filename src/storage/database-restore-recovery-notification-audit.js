
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION AUDIT
 * Version: 1.0.0
 *
 * Explicit notification delivery audit integration.
 *
 * Delegates durable hash-chain storage to the existing
 * DatabaseRestoreRecoveryAuditStore.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationAudit {
  constructor(options = {}) {
    const { auditStore } = options;

    if (
      !auditStore ||
      typeof auditStore.append !== "function" ||
      typeof auditStore.verify !== "function"
    ) {
      throw new TypeError(
        "A compatible recovery audit store is required"
      );
    }

    this.auditStore = auditStore;
  }

  recordDelivery(options = {}) {
    const {
      notification,
      outcome,
      details = {}
    } = options;

    if (
      !notification ||
      typeof notification.id !== "string" ||
      notification.id.trim() === ""
    ) {
      throw new TypeError("A valid notification is required");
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
      eventType: "notification.delivery",
      operationId: notification.id,
      outcome,
      evidenceReference: notification.dedupeKey ?? null,
      details: {
        notificationType: notification.type ?? null,
        attempts: notification.attempts ?? null,
        ...details
      }
    });
  }

  verify() {
    return this.auditStore.verify();
  }

  list() {
    if (typeof this.auditStore.list !== "function") {
      throw new Error("Audit store does not support list()");
    }

    return this.auditStore.list();
  }
}
