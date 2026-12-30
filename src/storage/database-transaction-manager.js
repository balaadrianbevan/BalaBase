
/*
 * BALABASE DATABASE TRANSACTION MANAGER
 * Version: 3.2.0
 *
 * Features:
 * - Serialized transactions
 * - Serialized read operations
 * - Shared read/write operation queue
 * - Active transaction context detection
 * - Active read context detection
 * - Bounded busy retries
 * - Rollback failure containment
 * - Connection quarantine
 * - Pending operation accounting
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const databaseStates = new WeakMap();
const transactionContext = new AsyncLocalStorage();
const readContext = new AsyncLocalStorage();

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
      pendingReads: 0,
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
      "Database transactions are unavailable after a rollback failure. Close and reopen the database connection before accepting operations."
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
    this.committedWriteWatermark =
      options.committedWriteWatermark ?? adapter.committedWriteWatermark ?? null;
    if (this.committedWriteWatermark !== null &&
        typeof this.committedWriteWatermark.recordCommittedWrite !== "function") {
      throw new TypeError("committedWriteWatermark must provide recordCommittedWrite.");
    }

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

  isInTransaction() {
    return (
      transactionContext.getStore()?.connection ===
      this.connection
    );
  }

  isInReadOperation() {
    return (
      readContext.getStore()?.connection ===
      this.connection
    );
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

  /*
   * READ OPERATIONS
   *
   * Reads outside a transaction enter the same queue
   * used by transactions.
   *
   * Reads inside an active transaction reuse that
   * transaction and can see its uncommitted changes.
   *
   * Nested reads reuse the current read operation.
   */

  async runReadOperation(callback) {
    if (typeof callback !== "function") {
      throw new TypeError(
        "A read operation callback is required."
      );
    }

    this.assertAvailable();

    if (
      this.isInTransaction() ||
      this.isInReadOperation()
    ) {
      return callback();
    }

    this.state.pendingReads++;

    const execute = async () => {
      try {
        this.assertAvailable();

        return await readContext.run(
          {
            connection: this.connection
          },
          callback
        );
      } finally {
        this.state.pendingReads--;

        if (this.state.pendingReads < 0) {
          this.state.pendingReads = 0;
          this.state.unavailable = true;

          this.state.unavailableReason =
            "Read operation accounting invariant violated.";
        }
      }
    };

    const task = this.state.tail.then(execute);

    this.state.tail = task.then(
      () => undefined,
      () => undefined
    );

    return task;
  }

  /*
   * WRITE TRANSACTIONS
   */

  async runTransaction(callback, options = {}) {
    if (typeof callback !== "function") {
      throw new Error(
        "Transaction callback must be a function."
      );
    }

    if (this.isInTransaction()) {
      throw new Error(
        "Nested transactions on the same database are not supported."
      );
    }

    if (this.isInReadOperation()) {
      throw new Error(
        "A write transaction cannot start inside a queued read operation."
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
      try {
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

          // The watermark update is part of the same transaction as the
          // application write. A failed commit or rollback cannot advance it.
          if (this.committedWriteWatermark) {
            this.committedWriteWatermark.recordCommittedWrite({ transactionId });
          }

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
                "A transaction rollback failed. The connection must be closed and reopened before further operations.";

              if (error && typeof error === "object") {
                error.rollbackError = rollbackError;
              }
            }
          }

          throw error;
        }
      } finally {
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

    this.state.tail = task.then(
      () => undefined,
      () => undefined
    );

    return task;
  }

  getStats() {
    return {
      pending: this.state.pending,
      pendingReads: this.state.pendingReads,
      pendingOperations:
        this.state.pending + this.state.pendingReads,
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
