
/*
 * BALABASE DATABASE TRANSACTION MANAGER
 * Version: 2.2.0
 *
 * Provides serialized SQLite transactions,
 * bounded lock retries, rollback protection
 * and connection quarantine after rollback failure.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const databaseStates = new WeakMap();
const transactionContext = new AsyncLocalStorage();

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function isBusyError(error) {
  return (
    String(error?.code || "").includes("SQLITE_BUSY") ||
    String(error?.code || "").includes("SQLITE_LOCKED") ||
    /database is locked|database table is locked/i.test(
      String(error?.message || "")
    )
  );
}

export class DatabaseTransactionUnavailableError extends Error {
  constructor() {
    super(
      "Database transactions are unavailable after a rollback failure. Close and reopen the database connection before accepting writes."
    );

    this.name = "DatabaseTransactionUnavailableError";
    this.code = "DATABASE_TRANSACTION_MANAGER_UNAVAILABLE";
  }
}

function getState(database) {
  let state = databaseStates.get(database);

  if (!state) {
    state = {
      tail: Promise.resolve(),
      pending: 0,
      started: 0,
      committed: 0,
      rolledBack: 0,
      failed: 0,
      busyRetries: 0,
      rollbackFailed: 0,
      unavailable: false,
      unavailableReason: null,
      lastFailureTransactionId: null
    };

    databaseStates.set(database, state);
  }

  return state;
}

export class DatabaseTransactionManager {
  constructor(adapter, options = {}) {
    if (
      !adapter ||
      !adapter.database ||
      typeof adapter.database.exec !== "function"
    ) {
      throw new Error(
        "A connected SQLite storage adapter is required."
      );
    }

    this.adapter = adapter;
    this.database = adapter.database;
    this.state = getState(this.database);

    this.defaultMaxBeginRetries =
      options.maxBeginRetries ?? 3;

    this.defaultRetryDelayMs =
      options.retryDelayMs ?? 100;

    if (
      !Number.isInteger(this.defaultMaxBeginRetries) ||
      this.defaultMaxBeginRetries < 0 ||
      this.defaultMaxBeginRetries > 10
    ) {
      throw new Error(
        "maxBeginRetries must be between 0 and 10."
      );
    }

    if (
      !Number.isInteger(this.defaultRetryDelayMs) ||
      this.defaultRetryDelayMs < 1 ||
      this.defaultRetryDelayMs > 5000
    ) {
      throw new Error(
        "retryDelayMs must be between 1 and 5000."
      );
    }
  }

  isAvailable() {
    return !this.state.unavailable;
  }

  assertAvailable() {
    if (this.state.unavailable) {
      throw new DatabaseTransactionUnavailableError();
    }
  }

  async beginWithRetry(maxRetries, retryDelayMs) {
    let attempt = 0;

    while (true) {
      try {
        this.database.exec("BEGIN IMMEDIATE;");
        return;
      } catch (error) {
        if (
          !isBusyError(error) ||
          attempt >= maxRetries
        ) {
          throw error;
        }

        attempt++;
        this.state.busyRetries++;

        await sleep(retryDelayMs * attempt);
      }
    }
  }

  async runTransaction(callback, options = {}) {
    if (typeof callback !== "function") {
      throw new Error(
        "Transaction callback must be a function."
      );
    }

    if (
      transactionContext.getStore()?.database ===
      this.database
    ) {
      throw new Error(
        "Nested transactions on the same database are not supported."
      );
    }

    const maxRetries =
      options.maxBeginRetries ??
      this.defaultMaxBeginRetries;

    const retryDelayMs =
      options.retryDelayMs ??
      this.defaultRetryDelayMs;

    if (
      !Number.isInteger(maxRetries) ||
      maxRetries < 0 ||
      maxRetries > 10
    ) {
      throw new Error(
        "Invalid transaction retry limit."
      );
    }

    if (
      !Number.isInteger(retryDelayMs) ||
      retryDelayMs < 1 ||
      retryDelayMs > 5000
    ) {
      throw new Error(
        "Invalid transaction retry delay."
      );
    }

    this.assertAvailable();

    const transactionId = randomUUID();

    this.state.pending++;

    const execute = async () => {
      /*
       * A transaction may have been queued before
       * another transaction made this connection unsafe.
       */
      if (this.state.unavailable) {
        this.state.pending--;
        throw new DatabaseTransactionUnavailableError();
      }

      let began = false;

      try {
        await this.beginWithRetry(
          maxRetries,
          retryDelayMs
        );

        began = true;
        this.state.started++;

        const result = await transactionContext.run(
          {
            database: this.database,
            transactionId
          },
          () => callback({
            adapter: this.adapter,
            database: this.database,
            transactionId
          })
        );

        this.database.exec("COMMIT;");

        began = false;
        this.state.committed++;

        return {
          success: true,
          transactionId,
          result
        };
      } catch (error) {
        this.state.failed++;
        this.state.lastFailureTransactionId = transactionId;

        if (began) {
          try {
            this.database.exec("ROLLBACK;");
            this.state.rolledBack++;
          } catch (rollbackError) {
            this.state.rollbackFailed++;

            this.state.unavailable = true;

            this.state.unavailableReason =
              "A SQLite rollback failed. The connection must be closed and reopened before further writes.";

            error.rollbackError = rollbackError;
          }
        }

        throw error;
      } finally {
        this.state.pending--;
      }
    };

    const task = this.state.tail.then(execute);

    this.state.tail = task.then(
      () => undefined,
      () => undefined
    );

    return task;
  }

  getStats() {
    return {
      pending: this.state.pending,
      started: this.state.started,
      committed: this.state.committed,
      rolledBack: this.state.rolledBack,
      failed: this.state.failed,
      busyRetries: this.state.busyRetries,
      rollbackFailed: this.state.rollbackFailed,
      unavailable: this.state.unavailable,
      unavailableReason: this.state.unavailableReason,
      lastFailureTransactionId:
        this.state.lastFailureTransactionId
    };
  }
}
