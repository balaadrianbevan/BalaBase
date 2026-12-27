
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION HEALTH
 * Version: 1.1.0
 *
 * Read-only notification system health assessment.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationHealth {
  constructor(options = {}) {
    const {
      outbox,
      auditStore = null,
      executionStore = null,
      heartbeat = null,
      metrics = null,
      operationalMonitor = null
    } = options;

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
    this.executionStore = executionStore;
    this.heartbeat = heartbeat;
    this.metrics = metrics;
    this.operationalMonitor = operationalMonitor;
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

    const execution = this.executionStore
      ? this.executionStore.latest()
      : null;

    const heartbeat = this.heartbeat
      ? this.heartbeat.inspect()
      : null;

    const metrics = this.metrics
      ? this.metrics.snapshot()
      : null;

    const operational = this.operationalMonitor
      ? this.operationalMonitor.assess()
      : null;

    const healthy =
      audit.valid !== false &&
      (!operational || operational.healthy === true);

    const status = !audit.valid
      ? "audit-integrity-failure"
      : !healthy
        ? "operational-health-failure"
        : "healthy";

    return {
      healthy,
      status,
      total: records.length,
      counts,
      audit,
      execution,
      heartbeat,
      metrics,
      operational,
      assessedAt: Date.now()
    };
  }
}
