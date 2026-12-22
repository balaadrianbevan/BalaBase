
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION HEALTH
 * Version: 1.0.0
 *
 * Read-only notification outbox health assessment.
 *
 * Does not mutate, retry or recover notifications.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationHealth {
  constructor(options = {}) {
    const { outbox, auditStore = null } = options;

    if (!outbox || typeof outbox.list !== "function") {
      throw new TypeError("A valid notification outbox is required");
    }

    if (
      auditStore !== null &&
      typeof auditStore.verify !== "function"
    ) {
      throw new TypeError("auditStore must provide verify()");
    }

    this.outbox = outbox;
    this.auditStore = auditStore;
  }

  assess() {
    const records = this.outbox.list({
      limit: Number.MAX_SAFE_INTEGER
    });

    if (!Array.isArray(records)) {
      throw new TypeError("Outbox list must return an array");
    }

    const counts = {
      pending: 0,
      processing: 0,
      sent: 0,
      failed: 0
    };

    for (const record of records) {
      if (!record || !Object.hasOwn(counts, record.status)) {
        throw new Error("Outbox contains an invalid notification status");
      }

      counts[record.status] += 1;
    }

    let audit = {
      checked: false,
      valid: null
    };

    if (this.auditStore) {
      const result = this.auditStore.verify();

      audit = {
        checked: true,
        valid: result.valid === true,
        records: result.records ?? 0,
        reason: result.reason ?? null
      };
    }

    const healthy = audit.valid !== false;

    return {
      healthy,
      status: healthy ? "healthy" : "audit-integrity-failure",
      total: records.length,
      counts,
      audit,
      assessedAt: Date.now()
    };
  }
}
