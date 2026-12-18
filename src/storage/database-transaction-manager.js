
/*
 * BALABASE DATABASE TRANSACTION MANAGER
 * Version: 3.0.0
 *
 * Provider-independent transaction orchestration.
 * Preserves serialized execution, bounded retries,
 * rollback protection, quarantine and statistics.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const transactionStates = new WeakMap();
const transactionContext = new AsyncLocalStorage();

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

export class DatabaseTransactionUnavailableError extends Error {
  constructor() {
    super(
      "Database transactions are unavailable after a rollback failure. Close and reopen the storage connection before accepting writes."
    );

    this.name = "DatabaseTransactionUnavailableError";
    this.code = "DATABASE_TRANSACTION_MANAGER_UNAVAILABLE";
  }
}

function getState(transactionAdapter) {
  let state = transactionStates.get(transactionAdapter);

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

    transactionStates.set(transactionAdapter, state);
  }

  return state;
}

export class DatabaseTransactionManager {
  constructor(adapter, options = {}) {
    const transactionAdapter = adapter?.transactionAdapter;

    if (
      !adapter ||
      !transactionAdapter ||
      typeof transactionAdapter.begin !== "function" ||
      typeof transactionAdapter.commit !== "function" ||
      typeof transactionAdapter.rollback !== "function" ||
      typeof transactionAdapter.isBusyError !== "function"
    ) {
      throw new Error(
        "A storage adapter with a valid transaction adapter is required."
      );
    }

    this.adapter = adapter;
    this.database = adapter.database ?? null;
    this.transactionAdapter = transactionAdapter;
    this.state = getState(transactionAdapter);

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
        await this.transactionAdapter.begin();
        return;
      } catch (error) {
        if (
          !this.transactionAdapter.isBusyError(error) ||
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
      transactionContext.getStore()?.transactionAdapter ===
      this.transactionAdapter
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
            transactionAdapter: this.transactionAdapter,
            transactionId
          },
          () => callback({
            adapter: this.adapter,
            database: this.database,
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
        this.state.lastFailureTransactionId = transactionId;

        if (began) {
          try {
            await this.transactionAdapter.rollback();
            this.state.rolledBack++;
          } catch (rollbackError) {
            this.state.rollbackFailed++;
            this.state.unavailable = true;

            this.state.unavailableReason =
              "A transaction rollback failed. The storage connection must be closed and reopened before further writes.";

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
