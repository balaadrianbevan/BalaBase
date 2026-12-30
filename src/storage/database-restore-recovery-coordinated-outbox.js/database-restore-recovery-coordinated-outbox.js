
/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATED OUTBOX
 * Version: 1.1.0
 *
 * Coordinates notification outbox mutations using an
 * exclusive filesystem lock.
 *
 * Features:
 * - Cross-process mutation coordination
 * - Ownership-checked lock release
 * - Synchronous mutation enforcement
 * - Explicit abandoned-processing recovery
 * - No automatic stale-lock takeover
 *
 * All processes sharing an outbox must use this wrapper.
 * Direct writes to the underlying outbox bypass locking.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseRestoreRecoveryIncidentLock
} from "../database-restore-recovery-incident-lock.js/database-restore-recovery-incident-lock.js";

export class DatabaseRestoreRecoveryCoordinatedOutbox {
  constructor(options = {}) {
    const {
      outbox,
      lockFilePath
    } = options;

    if (
      !outbox ||
      typeof outbox.enqueue !== "function" ||
      typeof outbox.claim !== "function" ||
      typeof outbox.markSent !== "function" ||
      typeof outbox.markFailed !== "function" ||
      typeof outbox.retry !== "function" ||
      typeof outbox.list !== "function"
    ) {
      throw new TypeError(
        "A compatible notification outbox is required"
      );
    }

    if (
      typeof lockFilePath !== "string" ||
      lockFilePath.trim().length === 0
    ) {
      throw new TypeError(
        "lockFilePath must be a non-empty string"
      );
    }

    this.outbox = outbox;
    this.lockFilePath = lockFilePath;
  }

  withLock(operation) {
    if (typeof operation !== "function") {
      throw new TypeError(
        "operation must be a function"
      );
    }

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath: this.lockFilePath
    });

    const acquired = lock.acquire();

    if (!acquired.acquired) {
      const error = new Error(
        "Notification outbox is currently locked"
      );

      error.code = "BALABASE_OUTBOX_LOCKED";

      throw error;
    }

    let result;
    let operationError;

    try {
      result = operation();

      if (
        result &&
        typeof result.then === "function"
      ) {
        throw new TypeError(
          "Outbox lock operations must be synchronous"
        );
      }
    } catch (error) {
      operationError = error;
    }

    let releaseError;

    try {
      const released = lock.release();

      if (!released.released) {
        releaseError = new Error(
          "Notification outbox lock ownership was lost"
        );
      }
    } catch (error) {
      releaseError = error;
    }

    if (operationError && releaseError) {
      throw new AggregateError(
        [operationError, releaseError],
        "Outbox operation and lock release both failed"
      );
    }

    if (operationError) {
      throw operationError;
    }

    if (releaseError) {
      throw releaseError;
    }

    return result;
  }

  enqueue(options) {
    return this.withLock(
      () => this.outbox.enqueue(options)
    );
  }

  claim(id) {
    return this.withLock(
      () => this.outbox.claim(id)
    );
  }

  markSent(id) {
    return this.withLock(
      () => this.outbox.markSent(id)
    );
  }

  markFailed(id, error) {
    return this.withLock(
      () => this.outbox.markFailed(id, error)
    );
  }

  retry(id) {
    return this.withLock(
      () => this.outbox.retry(id)
    );
  }

  removeSent(options) {
    if (typeof this.outbox.removeSent !== "function") {
      throw new Error(
        "The underlying outbox does not support removeSent"
      );
    }

    return this.withLock(
      () => this.outbox.removeSent(options)
    );
  }

  list(options) {
    return this.outbox.list(options);
  }

  getById(id) {
    if (typeof this.outbox.getById !== "function") {
      throw new Error(
        "The underlying outbox does not support getById"
      );
    }

    return this.outbox.getById(id);
  }

  getState() {
    if (typeof this.outbox.getState !== "function") {
      throw new Error(
        "The underlying outbox does not support getState"
      );
    }

    return this.outbox.getState();
  }

  recoverAbandonedProcessing(options = {}) {
    const {
      confirmed = false,
      minimumAgeMs = 5 * 60 * 1000,
      operatorReference
    } = options;

    if (confirmed !== true) {
      throw new Error(
        "Explicit confirmation is required for processing recovery"
      );
    }

    if (
      !Number.isFinite(minimumAgeMs) ||
      minimumAgeMs < 1
    ) {
      throw new RangeError(
        "minimumAgeMs must be a positive number"
      );
    }

    if (
      typeof operatorReference !== "string" ||
      operatorReference.trim().length === 0
    ) {
      throw new TypeError(
        "A non-empty operatorReference is required"
      );
    }

    return this.withLock(() => {
      const cutoff = Date.now() - minimumAgeMs;

      const processing = this.outbox.list({
        status: "processing",
        limit: Number.MAX_SAFE_INTEGER
      });

      if (!Array.isArray(processing)) {
        throw new TypeError(
          "Outbox list must return an array"
        );
      }

      const recovered = [];

      for (const record of processing) {
        if (
          !record ||
          typeof record.id !== "string" ||
          !Number.isFinite(record.updatedAt)
        ) {
          throw new Error(
            "Processing record has an invalid structure"
          );
        }

        if (record.updatedAt > cutoff) {
          continue;
        }

        /*
         * Do not automatically retry here.
         *
         * The previous provider may already have accepted
         * the notification before the worker stopped.
         * Marking it failed preserves a reviewable state
         * without automatically causing another delivery.
         */
        this.outbox.markFailed(
          record.id,
          "Processing interrupted; explicit recovery requested"
        );

        recovered.push(record.id);
      }

      return {
        examined: processing.length,
        recovered: recovered.length,
        notificationIds: recovered,
        status: "failed-pending-review",
        operatorReference,
        recoveredAt: Date.now()
      };
    });
  }
}
