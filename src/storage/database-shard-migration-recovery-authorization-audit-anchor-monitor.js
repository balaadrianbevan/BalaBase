
/*
 * BALABASE RECOVERY AUDIT ANCHOR MONITOR
 * Version: 1.5.0
 * FOR THE GLORY OF YAHUAH
 */

export class RecoveryAuditAnchorMonitorError extends Error {
  constructor(message, code = "ANCHOR_MONITOR_ERROR") {
    super(message);
    this.name = "RecoveryAuditAnchorMonitorError";
    this.code = code;
  }
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditAnchorMonitor {
  constructor(options = {}) {
    if (
      !options.outbox ||
      typeof options.outbox.summary !== "function" ||
      typeof options.outbox.listForRequest !== "function"
    ) {
      throw new RecoveryAuditAnchorMonitorError(
        "A compatible anchor outbox is required.",
        "INVALID_OUTBOX"
      );
    }

    this.outbox = options.outbox;
    this.clock = options.clock ?? (() => Date.now());

    if (typeof this.clock !== "function") {
      throw new RecoveryAuditAnchorMonitorError(
        "A clock function is required.",
        "INVALID_CLOCK"
      );
    }
  }

  inspect() {
    const summary = this.outbox.summary();

    let status = "HEALTHY";

    if (summary.pending > 0 && summary.anchored === 0) {
      status = "ANCHORING_PENDING";
    } else if (summary.pending > 0) {
      status = "PARTIALLY_ANCHORED";
    }

    return Object.freeze({
      status,
      total: summary.total,
      pending: summary.pending,
      anchored: summary.anchored,
      healthy: summary.pending === 0,
      readOnly: true,
      checkedAt: new Date(this.clock()).toISOString()
    });
  }

  inspectRequest(requestId) {
    const records = this.outbox.listForRequest(requestId);

    if (records.length === 0) {
      return Object.freeze({
        requestId,
        status: "NO_ANCHOR_RECORDS",
        total: 0,
        pending: 0,
        anchored: 0,
        readOnly: true
      });
    }

    const pending = records.filter(item => item.status === "PENDING");
    const anchored = records.filter(item => item.status === "ANCHORED");

    let status = "HEALTHY";

    if (pending.length > 0 && anchored.length === 0) {
      status = "ANCHORING_PENDING";
    } else if (pending.length > 0) {
      status = "PARTIALLY_ANCHORED";
    }

    return Object.freeze({
      requestId,
      status,
      total: records.length,
      pending: pending.length,
      anchored: anchored.length,
      latestRevision: records.at(-1).revision,
      latestStatus: records.at(-1).status,
      readOnly: true
    });
  }
}
