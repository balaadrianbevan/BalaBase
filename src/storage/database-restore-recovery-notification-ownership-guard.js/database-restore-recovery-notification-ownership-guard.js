/*
 * BALABASE NOTIFICATION OWNERSHIP GUARD
 * Version: 1.0.0
 *
 * Prevents a worker from acting without an active,
 * explicitly acquired ownership lock.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationOwnershipGuard {
  constructor(options = {}) {
    if (!options.lockFactory ||
        typeof options.lockFactory !== "function") {
      throw new TypeError("lockFactory is required");
    }

    this.lockFactory = options.lockFactory;
    this.lock = null;
    this.acquired = false;
  }

  acquire() {
    if (this.acquired) {
      throw new Error("Ownership is already acquired");
    }

    const lock = this.lockFactory();

    if (!lock ||
        typeof lock.acquire !== "function" ||
        typeof lock.release !== "function") {
      throw new TypeError("Invalid ownership lock");
    }

    const result = lock.acquire();

    if (!result || result.acquired !== true) {
      return {
        acquired: false,
        reason: "ownership-lock-unavailable"
      };
    }

    this.lock = lock;
    this.acquired = true;

    return {
      acquired: true
    };
  }

  assertOwned() {
    if (!this.acquired || !this.lock) {
      const error = new Error(
        "Worker does not own the execution lock"
      );

      error.code = "BALABASE_WORKER_NOT_OWNER";
      throw error;
    }

    if (typeof this.lock.inspect === "function") {
      const inspection = this.lock.inspect();

      if (!inspection || inspection.exists !== true) {
        this.acquired = false;

        const error = new Error(
          "Worker ownership could not be verified"
        );

        error.code = "BALABASE_WORKER_OWNERSHIP_UNVERIFIED";
        throw error;
      }
    }

    return true;
  }

  release() {
    if (!this.acquired || !this.lock) {
      return {
        released: false,
        reason: "not-owner"
      };
    }

    const result = this.lock.release();

    if (!result || result.released !== true) {
      throw new Error("Worker ownership release failed");
    }

    this.lock = null;
    this.acquired = false;

    return {
      released: true
    };
  }
}
