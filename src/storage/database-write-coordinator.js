
/*
 * BALABASE DATABASE WRITE COORDINATOR
 * Version: 2.2.0
 *
 * Connects core database writes to the bounded
 * SQLite transaction and concurrency systems.
 *
 * Preserves the complete transaction context and
 * transaction result returned by the manager.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseConcurrencyController
} from "./database-concurrency-controller.js";

export class DatabaseWriteCoordinator {
  constructor(storage, options = {}) {
    if (
      !storage ||
      !storage.database ||
      typeof storage.database.exec !== "function"
    ) {
      throw new TypeError(
        "A connected transactional storage adapter is required."
      );
    }

    this.storage = storage;

    this.controller =
      new DatabaseConcurrencyController(
        storage,
        {
          maxPendingTransactions:
            options.maxPendingTransactions ?? 100,

          transactionOptions:
            options.transactionOptions || {}
        }
      );
  }

  async runTransaction(callback, options = {}) {
    if (typeof callback !== "function") {
      throw new TypeError(
        "A database write callback must be a function."
      );
    }

    /*
     * Forward the complete context supplied by
     * DatabaseTransactionManager.
     *
     * This includes:
     * - adapter
     * - database
     * - transactionAdapter
     * - transactionId
     *
     * Preserve the manager's result envelope:
     * { success, transactionId, result }
     */
    return this.controller.runTransaction(
      context => callback({
        adapter: context.adapter,
        database: context.database,
        transactionAdapter: context.transactionAdapter,
        transactionId: context.transactionId
      }),
      options
    );
  }

  getStats() {
    return this.controller.getStats();
  }
}
