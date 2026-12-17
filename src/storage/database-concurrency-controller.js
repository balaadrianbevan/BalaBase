
/*
 * BALABASE DATABASE CONCURRENCY CONTROLLER
 * Version: 2.2.0
 *
 * Bounds pending transactions and prevents new
 * writes when the transaction manager quarantines
 * an unsafe database connection.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseTransactionManager,
  DatabaseTransactionUnavailableError
} from "./database-transaction-manager.js";

export class DatabaseConcurrencyController {
  constructor(adapter, options = {}) {
    this.maxPendingTransactions =
      options.maxPendingTransactions ?? 100;

    if (
      !Number.isInteger(this.maxPendingTransactions) ||
      this.maxPendingTransactions < 1 ||
      this.maxPendingTransactions > 10000
    ) {
      throw new Error(
        "maxPendingTransactions must be between 1 and 10000."
      );
    }

    this.transactionManager =
      options.transactionManager ||
      new DatabaseTransactionManager(
        adapter,
        options.transactionOptions
      );

    if (
      !(this.transactionManager instanceof
        DatabaseTransactionManager)
    ) {
      throw new Error(
        "A valid DatabaseTransactionManager is required."
      );
    }

    if (
      this.transactionManager.adapter !== adapter
    ) {
      throw new Error(
        "Transaction manager belongs to a different adapter."
      );
    }

    this.pending = 0;
    this.accepted = 0;
    this.rejected = 0;
    this.completed = 0;
  }

  async runTransaction(callback, options = {}) {
    if (typeof callback !== "function") {
      throw new Error(
        "Transaction callback must be a function."
      );
    }

    if (!this.transactionManager.isAvailable()) {
      this.rejected++;
      throw new DatabaseTransactionUnavailableError();
    }

    if (
      this.pending >= this.maxPendingTransactions
    ) {
      this.rejected++;

      throw new Error(
        "Database transaction queue is full."
      );
    }

    this.pending++;
    this.accepted++;

    try {
      const result =
        await this.transactionManager.runTransaction(
          callback,
          options
        );

      this.completed++;

      return result;
    } finally {
      this.pending--;
    }
  }

  getStats() {
    const transactionManager =
      this.transactionManager.getStats();

    return {
      pending: this.pending,
      accepted: this.accepted,
      rejected: this.rejected,
      completed: this.completed,
      maxPendingTransactions:
        this.maxPendingTransactions,
      available: !transactionManager.unavailable,
      transactionManager
    };
  }
}
