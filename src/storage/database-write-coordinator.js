
/*
 * BALABASE DATABASE WRITE COORDINATOR
 * Version: 2.1.0
 *
 * Connects core database writes to the bounded
 * SQLite transaction and concurrency systems.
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
        "A database write callback is required."
      );
    }

    return this.controller.runTransaction(
      async ({ transactionId }) => {
        return callback({
          transactionId
        });
      },
      options
    );
  }

  getStats() {
    return this.controller.getStats();
  }
}
