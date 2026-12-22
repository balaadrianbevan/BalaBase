
/*
 * BALABASE NOTIFICATION WORKER SHUTDOWN
 * Version: 1.0.0
 *
 * Explicit graceful shutdown of an owned worker execution.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationWorkerShutdown {
  constructor(options = {}) {
    const { coordinator } = options;

    if (
      !coordinator ||
      typeof coordinator.finish !== "function"
    ) {
      throw new TypeError("A valid worker coordinator is required");
    }

    this.coordinator = coordinator;
    this.shuttingDown = false;
  }

  shutdown(options = {}) {
    if (this.shuttingDown) {
      throw new Error("Worker shutdown is already in progress");
    }

    this.shuttingDown = true;

    try {
      return this.coordinator.finish({
        status: options.failed === true
          ? "failed"
          : "stopped",
        error: options.error ?? null
      });
    } finally {
      this.shuttingDown = false;
    }
  }
}
