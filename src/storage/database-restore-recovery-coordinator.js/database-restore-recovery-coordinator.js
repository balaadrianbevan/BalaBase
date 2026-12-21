
/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATOR
 * Version: 1.0.0
 *
 * Coordinates policy validation, destination locking,
 * durable operation journaling and database restoration.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryCoordinator {
  constructor(options = {}) {
    const {
      restoreService,
      policy,
      journal,
      lock
    } = options;

    if (
      !restoreService ||
      typeof restoreService.restoreDatabase !== "function"
    ) {
      throw new Error("A valid restore service is required.");
    }

    if (
      !policy ||
      typeof policy.validateRestore !== "function"
    ) {
      throw new Error("A valid restore recovery policy is required.");
    }

    if (
      !journal ||
      typeof journal.append !== "function"
    ) {
      throw new Error("A valid restore operation journal is required.");
    }

    if (
      !lock ||
      typeof lock.acquire !== "function"
    ) {
      throw new Error("A valid restore operation lock is required.");
    }

    this.restoreService = restoreService;
    this.policy = policy;
    this.journal = journal;
    this.lock = lock;
  }

  async restore(options = {}) {
    this.policy.validateRestore(options);

    if (
      typeof options.destinationPath !== "string" ||
      !options.destinationPath.trim()
    ) {
      throw new Error("Restore destination path is required.");
    }

    const lease = this.lock.acquire(
      options.destinationPath
    );

    let operation;

    try {
      operation = this.journal.append("started", {
        destinationPath: options.destinationPath,
        backupPath: options.backupPath
      });

      try {
        const result =
          await this.restoreService.restoreDatabase(options);

        this.journal.append("succeeded", {
          operationId: operation.operationId,
          destinationPath: options.destinationPath,
          backupPath: options.backupPath
        });

        return {
          ...result,
          operationId: operation.operationId
        };
      } catch (error) {
        try {
          this.journal.append("failed", {
            operationId: operation.operationId,
            destinationPath: options.destinationPath,
            backupPath: options.backupPath,
            error: error.message
          });
        } catch (journalError) {
          error.journalError = journalError;
        }

        throw error;
      }
    } finally {
      lease.release();
    }
  }

  getIncompleteOperations() {
    if (
      typeof this.journal.getIncompleteOperations !== "function"
    ) {
      throw new Error(
        "Journal does not support incomplete operation inspection."
      );
    }

    return this.journal.getIncompleteOperations();
  }
}
