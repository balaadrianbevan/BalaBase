/*
 * BALABASE NOTIFICATION WORKER RUNNER
 * Version: 1.0.0
 *
 * Runs notification delivery under exclusive worker ownership.
 *
 * The coordinator owns execution lifecycle.
 * The worker must not create a second execution lifecycle.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationWorkerRunner {
  constructor(options = {}) {
    const {
      worker,
      coordinator
    } = options;

    if (!worker || typeof worker.runOnce !== "function") {
      throw new TypeError("A valid notification worker is required");
    }

    if (
      worker.executionStore !== null ||
      worker.heartbeat !== null
    ) {
      throw new Error(
        "Worker executionStore and heartbeat must be null; runner owns lifecycle"
      );
    }

    if (
      !coordinator ||
      typeof coordinator.start !== "function" ||
      typeof coordinator.assertOwnership !== "function" ||
      typeof coordinator.finish !== "function"
    ) {
      throw new TypeError("A valid worker coordinator is required");
    }

    this.worker = worker;
    this.coordinator = coordinator;
    this.running = false;
  }

  async runOnce() {
    if (this.running) {
      throw new Error("Worker runner is already executing");
    }

    this.running = true;

    let started;

    try {
      started = await this.coordinator.start();

      if (!started || started.started !== true) {
        return {
          started: false,
          reason: started?.reason ?? "ownership-unavailable"
        };
      }

      this.coordinator.assertOwnership();

      let summary;

      try {
        summary = await this.worker.runOnce();
      } catch (workerError) {
        try {
          this.coordinator.finish({
            status: "failed",
            error: workerError instanceof Error
              ? workerError.message
              : String(workerError)
          });
        } catch (finishError) {
          throw new AggregateError(
            [workerError, finishError],
            "Worker execution and failure finalization both failed"
          );
        }

        throw workerError;
      }

      this.coordinator.assertOwnership();

      this.coordinator.finish({
        status: "completed"
      });

      return {
        ...summary,
        started: true,
        workerExecutionId: started.executionId,
        lifecycleManagedByCoordinator: true
      };
    } finally {
      this.running = false;
    }
  }
}
