/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATOR
 * Version: 1.1.0
 *
 * Features:
 * - Recovery policy enforcement
 * - Cross-process destination locking
 * - Durable operation state recording
 * - Unresolved-operation protection
 * - Failed-attempt limits
 * - Guaranteed lock release
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { resolve } from "node:path";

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
      typeof journal.append !== "function" ||
      typeof journal.list !== "function" ||
      typeof journal.getIncompleteOperations !== "function"
    ) {
      throw new Error("A compatible restore journal is required.");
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

  getFailedAttempts(destinationPath) {
    const destination = resolve(destinationPath);
    const records = this.journal.list();
    const operations = new Map();

    for (const record of records) {
      if (
        record.state === "started" &&
        record.destinationPath &&
        resolve(record.destinationPath) === destination
      ) {
        operations.set(record.operationId, {
          started: true,
          failed: false
        });
      }

      if (record.state === "failed") {
        const operation = operations.get(record.operationId);

        if (operation) {
          operation.failed = true;
        }
      }
    }

    return [...operations.values()]
      .filter(operation => operation.failed)
      .length;
  }

  assertNoIncompleteOperation(destinationPath) {
    const destination = resolve(destinationPath);

    const incomplete =
      this.journal.getIncompleteOperations();

    const matching = incomplete.find(record =>
      record.destinationPath &&
      resolve(record.destinationPath) === destination
    );

    if (matching) {
      throw new Error(
        "An earlier restore operation is unresolved for this destination. Manual recovery assessment is required."
      );
    }
  }

  async restore(options = {}) {
    this.policy.validateRestore(options);

    if (
      typeof options.destinationPath !== "string" ||
      !options.destinationPath.trim()
    ) {
      throw new Error("Restore destination path is required.");
    }

    const destination = resolve(options.destinationPath);

    this.assertNoIncompleteOperation(destination);

    if (
      this.getFailedAttempts(destination) >=
      this.policy.maximumAttempts
    ) {
      throw new Error(
        "Maximum failed restore attempts reached."
      );
    }

    const lease = this.lock.acquire(destination);

    let operation;

    try {
      /*
       * Check again after acquiring the lock.
       */
      this.assertNoIncompleteOperation(destination);

      operation = this.journal.append("started", {
        destinationPath: destination,
        backupPath: options.backupPath
      });

      try {
        const result =
          await this.restoreService.restoreDatabase(options);

        this.journal.append("succeeded", {
          operationId: operation.operationId,
          destinationPath: destination,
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
            destinationPath: destination,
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
    return this.journal.getIncompleteOperations();
  }
}
