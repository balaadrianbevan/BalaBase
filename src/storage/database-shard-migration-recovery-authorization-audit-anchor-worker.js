
/*
 * BALABASE RECOVERY AUDIT ANCHOR WORKER
 * Version: 1.6.0
 * FOR THE GLORY OF YAHUAH
 *
 * Explicit execution only.
 * No background timer is started automatically.
 */

export class RecoveryAuditAnchorWorkerError extends Error {
  constructor(message, code = "ANCHOR_WORKER_ERROR") {
    super(message);
    this.name = "RecoveryAuditAnchorWorkerError";
    this.code = code;
  }
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditAnchorWorker {
  constructor(options = {}) {
    if (
      !options.coordinator ||
      typeof options.coordinator.anchorPending !== "function"
    ) {
      throw new RecoveryAuditAnchorWorkerError(
        "A compatible anchor coordinator is required.",
        "INVALID_COORDINATOR"
      );
    }

    this.coordinator = options.coordinator;
    this.running = false;
    this.closed = false;
  }

  async runOnce(options = {}) {
    if (this.closed) {
      throw new RecoveryAuditAnchorWorkerError(
        "Worker is closed.",
        "WORKER_CLOSED"
      );
    }

    if (this.running) {
      throw new RecoveryAuditAnchorWorkerError(
        "This worker is already processing a batch.",
        "WORKER_ALREADY_RUNNING"
      );
    }

    this.running = true;

    try {
      const result = await this.coordinator.anchorPending({
        limit: options.limit ?? 25
      });

      return Object.freeze({
        workerRun: true,
        workerId: result.workerId,
        processed: result.processed,
        anchored: result.anchored,
        failed: result.failed,
        results: result.results
      });
    } finally {
      this.running = false;
    }
  }

  close() {
    if (this.running) {
      throw new RecoveryAuditAnchorWorkerError(
        "Cannot close a worker during an active run.",
        "WORKER_BUSY"
      );
    }

    this.closed = true;

    return Object.freeze({
      success: true,
      closed: true
    });
  }
}
