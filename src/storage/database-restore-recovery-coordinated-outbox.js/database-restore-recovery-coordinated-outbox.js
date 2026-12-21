
/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATED OUTBOX
 * Version: 1.0.0
 *
 * Coordinates notification outbox mutations using an
 * exclusive filesystem lock.
 *
 * Features:
 * - Cross-process exclusive mutation coordination
 * - Ownership-checked lock release
 * - Durable notification outbox delegation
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
} from "./database-restore-recovery-incident-lock.js";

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
      throw new TypeError("A compatible notification outbox is required");
    }

    if (
      typeof lockFilePath !== "string" ||
      lockFilePath.trim().length === 0
    ) {
      throw new TypeError("lockFilePath must be a non-empty string");
    }

    this.outbox = outbox;
    this.lockFilePath = lockFilePath;
  }

  withLock(operation) {
    if (typeof operation !== "function") {
      throw new TypeError("operation must be a function");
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
    return this.withLock(
      () => this.outbox.removeSent(options)
    );
  }

  list(options) {
    return this.outbox.list(options);
  }

  getById(id) {
    return this.outbox.getById(id);
  }

  getState() {
    return this.outbox.getState();
  }

  recoverAbandonedProcessing(options = {}) {
    const {
      confirmed = false,
      minimumAgeMs = 5 * 60 * 1000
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

    return this.withLock(() => {
      const cutoff = Date.now() - minimumAgeMs;

      const processing = this.outbox.list({
        status: "processing",
        limit: Number.MAX_SAFE_INTEGER
      });

      const recovered = [];

      for (const record of processing) {
        if (record.updatedAt > cutoff) {
          continue;
        }

        /*
         * The operator must first establish that the original
         * worker is no longer running. Age alone cannot prove it.
         *
         * Mark failed first. If the process stops before retry(),
         * the record remains failed and can be reviewed manually.
         */
        this.outbox.markFailed(
          record.id,
          "Processing interrupted; explicit recovery requested"
        );

        this.outbox.retry(record.id);

        recovered.push(record.id);
      }

      return {
        examined: processing.length,
        recovered: recovered.length,
        notificationIds: recovered
      };
    });
  }
}
