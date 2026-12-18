
/*
 * BALABASE DATABASE TRANSACTION MANAGER
 * Version: 3.0.2
 *
 * Features:
 * - Serialized transactions
 * - SQLite transaction adapter integration
 * - Legacy SQLite adapter compatibility
 * - Bounded busy retries
 * - Rollback failure containment
 * - Connection quarantine
 * - Accurate pending transaction accounting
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

function createLegacyTransactionAdapter(database) {
  if (!database || typeof database.exec !== "function") {
    return null;
  }

  return {
    begin() {
      database.exec("BEGIN IMMEDIATE;");
    },

    commit() {
      database.exec("COMMIT;");
    },

    rollback() {
      database.exec("ROLLBACK;");
    },

    isBusyError
  };
}

function getState(connection) {
  let state = databaseStates.get(connection);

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

    databaseStates.set(connection, state);
  }

  return state;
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

export class DatabaseTransactionManager {
  constructor(adapter, options = {}) {
    if (!adapter || typeof adapter !== "object") {
      throw new Error("A valid storage adapter is required.");
    }

    this.adapter = adapter;
    this.database = adapter.database ?? null;

    this.transactionAdapter =
      adapter.transactionAdapter ??
      createLegacyTransactionAdapter(this.database);

    if (
      !this.transactionAdapter ||
      typeof this.transactionAdapter.begin !== "function" ||
      typeof this.transactionAdapter.commit !== "function" ||
      typeof this.transactionAdapter.rollback !== "function"
    ) {
      throw new Error(
        "A storage adapter with valid transaction operations is required."
      );
    }

    this.connection =
      this.database ?? this.transactionAdapter;

    this.state = getState(this.connection);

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

  isBusy(error) {
    if (
      typeof this.transactionAdapter.isBusyError === "function"
    ) {
      return this.transactionAdapter.isBusyError(error);
    }

    return isBusyError(error);
  }

  async beginWithRetry(maxRetries, retryDelayMs) {
    let attempt = 0;

    while (true) {
      try {
        await this.transactionAdapter.begin();
        return;
      } catch (error) {
        if (
          !this.isBusy(error) ||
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
      transactionContext.getStore()?.connection ===
      this.connection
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

    /*
     * Count the transaction when it is accepted.
     * The outer finally block decrements it exactly once,
     * regardless of success, failure or quarantine.
     */
    this.state.pending++;

    const execute = async () => {
      try {
        /*
         * A transaction can be queued while another
         * transaction is running. Recheck quarantine
         * immediately before beginning.
         */
        this.assertAvailable();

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
              connection: this.connection,
              transactionId
            },
            () => callback({
              adapter: this.adapter,
              database: this.database,
              transactionAdapter: this.transactionAdapter,
              transactionId
            })
          );

          await this.transactionAdapter.commit();

          began = false;
          this.state.committed++;

          return {
            success: true,
            transactionId,
            result
          };
        } catch (error) {
          this.state.failed++;
          this.state.lastFailureTransactionId =
            transactionId;

          if (began) {
            try {
              await this.transactionAdapter.rollback();
              this.state.rolledBack++;
            } catch (rollbackError) {
              this.state.rollbackFailed++;
              this.state.unavailable = true;

              this.state.unavailableReason =
                "A transaction rollback failed. The connection must be closed and reopened before further writes.";

              if (error && typeof error === "object") {
                error.rollbackError = rollbackError;
              }
            }
          }

          throw error;
        }
      } finally {
        /*
         * THE SINGLE PENDING-COUNT CLEANUP POINT.
         *
         * This also runs when assertAvailable() rejects
         * a queued transaction after connection quarantine.
         */
        this.state.pending--;

        if (this.state.pending < 0) {
          this.state.pending = 0;
          this.state.unavailable = true;
          this.state.unavailableReason =
            "Transaction accounting invariant violated.";
        }
      }
    };

    const task = this.state.tail.then(execute);

    /*
     * Keep the queue operational after a rejected task.
     * The caller still receives the original task rejection.
     */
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
