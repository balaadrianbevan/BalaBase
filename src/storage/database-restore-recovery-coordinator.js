
/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATOR
 * Version: 1.2.0
 *
 * Adds mandatory trusted authorization before restoration.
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
      lock,
      authorizationEnforcer
    } = options;

    if (!restoreService ||
        typeof restoreService.restoreDatabase !== "function") {
      throw new Error("A valid restore service is required.");
    }

    if (!policy ||
        typeof policy.validateRestore !== "function") {
      throw new Error("A valid recovery policy is required.");
    }

    if (!journal ||
        typeof journal.append !== "function" ||
        typeof journal.list !== "function" ||
        typeof journal.getIncompleteOperations !== "function") {
      throw new Error("A compatible restore journal is required.");
    }

    if (!lock || typeof lock.acquire !== "function") {
      throw new Error("A valid restore operation lock is required.");
    }

    if (!authorizationEnforcer ||
        typeof authorizationEnforcer.enforce !== "function") {
      throw new Error("Trusted restore authorization is required.");
    }

    this.restoreService = restoreService;
    this.policy = policy;
    this.journal = journal;
    this.lock = lock;
    this.authorizationEnforcer = authorizationEnforcer;
  }

  getFailedAttempts(destinationPath) {
    const destination = resolve(destinationPath);
    const operations = new Map();

    for (const record of this.journal.list()) {
      if (
        record.state === "started" &&
        record.destinationPath &&
        resolve(record.destinationPath) === destination
      ) {
        operations.set(record.operationId, false);
      }

      if (record.state === "failed") {
        if (operations.has(record.operationId)) {
          operations.set(record.operationId, true);
        }
      }
    }

    return [...operations.values()].filter(Boolean).length;
  }

  assertNoIncompleteOperation(destinationPath) {
    const destination = resolve(destinationPath);

    const matching =
      this.journal.getIncompleteOperations().find(record =>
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

    if (options.explicitlyRequested !== true) {
      throw new Error("Explicit restore request is required.");
    }

    const destination = resolve(options.destinationPath);

    if (
      this.getFailedAttempts(destination) >=
      this.policy.maximumAttempts
    ) {
      throw new Error("Maximum failed restore attempts reached.");
    }

    const authorization =
      await this.authorizationEnforcer.enforce({
        principalId: options.principalId,
        resourceId: options.resourceId ?? destination,
        operatorReference: options.operatorReference
      });

    if (!authorization || authorization.authorized !== true) {
      throw new Error("Restore authorization denied.");
    }

    this.assertNoIncompleteOperation(destination);

    const lease = this.lock.acquire(destination);

    if (!lease || typeof lease.release !== "function") {
      throw new Error("Restore lock acquisition failed.");
    }

    let operation;

    try {
      this.assertNoIncompleteOperation(destination);

      operation = this.journal.append("started", {
        destinationPath: destination,
        backupPath: options.backupPath,
        authorizationId: authorization.authorizationId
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
            error: String(error.message ?? error)
          });
        } catch (journalError) {
          throw new AggregateError(
            [error, journalError],
            "Restore and failure journaling both failed"
          );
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
