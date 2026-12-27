
/*
 * BALABASE AUDIT ANCHOR RETRY INTEGRATION
 * Version: 2.3.0
 * FOR THE GLORY OF YAHUAH
 *
 * Connects durable retry schedules to targeted checkpoint anchoring.
 * Explicit execution only. No background timer.
 */

export class AuditAnchorRetryIntegrationError extends Error {
  constructor(message, code = "RETRY_INTEGRATION_ERROR") {
    super(message);
    this.name = "AuditAnchorRetryIntegrationError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new AuditAnchorRetryIntegrationError(message, code);
}

export class DatabaseShardMigrationAuditAnchorRetryIntegration {
  constructor(options = {}) {
    const { retryManager, coordinator } = options;

    if (
      !retryManager ||
      typeof retryManager.schedule !== "function" ||
      typeof retryManager.claimDue !== "function" ||
      typeof retryManager.recordFailure !== "function" ||
      typeof retryManager.markCompleted !== "function"
    ) {
      fail("A compatible retry manager is required.", "INVALID_RETRY_MANAGER");
    }

    if (
      !coordinator ||
      typeof coordinator.anchorSpecific !== "function" ||
      !coordinator.outbox ||
      typeof coordinator.outbox.get !== "function"
    ) {
      fail(
        "A targeted anchor coordinator is required.",
        "INVALID_COORDINATOR"
      );
    }

    this.retryManager = retryManager;
    this.coordinator = coordinator;
    this.running = false;
    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      fail("Retry integration is closed.", "INTEGRATION_CLOSED");
    }
  }

  schedule(requestId, revision) {
    this.ensureOpen();

    const checkpoint = this.coordinator.outbox.get(
      requestId,
      revision
    );

    if (!checkpoint) {
      fail("Checkpoint does not exist.", "CHECKPOINT_NOT_FOUND");
    }

    if (checkpoint.status !== "PENDING") {
      fail(
        "Only pending checkpoints can be scheduled.",
        "CHECKPOINT_NOT_PENDING"
      );
    }

    return this.retryManager.schedule(requestId, revision);
  }

  async runOnce(options = {}) {
    this.ensureOpen();

    if (this.running) {
      fail("A retry batch is already running.", "ALREADY_RUNNING");
    }

    const limit = options.limit ?? 25;

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      fail("Invalid retry batch limit.", "INVALID_LIMIT");
    }

    this.running = true;

    try {
      const claimed = this.retryManager.claimDue(limit);
      const results = [];

      for (const item of claimed) {
        try {
          const outcome = await this.coordinator.anchorSpecific(
            item.requestId,
            item.revision
          );

          if (outcome.anchored) {
            const completed = this.retryManager.markCompleted(item);

            results.push(Object.freeze({
              requestId: item.requestId,
              revision: item.revision,
              completed: true,
              status: completed.status,
              anchorId: outcome.anchorId ?? null,
              alreadyAnchored: outcome.alreadyAnchored === true
            }));

          } else {
            const retry = this.retryManager.recordFailure(
              item,
              new Error(
                outcome.errorCode ??
                outcome.reason ??
                "Checkpoint anchoring did not complete."
              )
            );

            results.push(Object.freeze({
              requestId: item.requestId,
              revision: item.revision,
              completed: false,
              retryStatus: retry.status,
              attempts: retry.attempts,
              reason: outcome.reason ?? outcome.errorCode ?? "ANCHOR_FAILED"
            }));
          }

        } catch (error) {
          let retryStatus = "CLAIM_LOST";
          let attempts = null;

          try {
            const retry = this.retryManager.recordFailure(item, error);
            retryStatus = retry.status;
            attempts = retry.attempts;
          } catch {
            // Do not modify a retry claim that is no longer owned.
          }

          results.push(Object.freeze({
            requestId: item.requestId,
            revision: item.revision,
            completed: false,
            retryStatus,
            attempts,
            errorCode: error?.code ?? "RETRY_PROCESSING_FAILED"
          }));
        }
      }

      return Object.freeze({
        success: true,
        workerRun: true,
        processed: results.length,
        completed: results.filter(item => item.completed).length,
        failed: results.filter(item => !item.completed).length,
        results: Object.freeze(results)
      });

    } finally {
      this.running = false;
    }
  }

  close() {
    if (this.running) {
      fail("Cannot close during an active retry batch.", "WORKER_BUSY");
    }

    this.closed = true;

    return Object.freeze({
      success: true,
      closed: true
    });
  }
}
