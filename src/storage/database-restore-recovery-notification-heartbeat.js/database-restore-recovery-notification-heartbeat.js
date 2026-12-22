
/*
 * BALABASE NOTIFICATION WORKER HEARTBEAT
 * Version: 1.0.0
 *
 * Records and inspects worker heartbeat information.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationHeartbeat {
  constructor(options = {}) {
    const {
      staleAfterMs = 60_000,
      clock = Date.now
    } = options;

    if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs < 1) {
      throw new RangeError("staleAfterMs must be positive");
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    this.staleAfterMs = staleAfterMs;
    this.clock = clock;
    this.current = null;
  }

  touch(options = {}) {
    const { executionId, timestamp = this.clock() } = options;

    if (
      typeof executionId !== "string" ||
      executionId.trim().length === 0
    ) {
      throw new TypeError("executionId is required");
    }

    if (!Number.isFinite(timestamp)) {
      throw new TypeError("timestamp must be finite");
    }

    if (
      this.current &&
      this.current.executionId !== executionId
    ) {
      throw new Error("Another worker execution owns this heartbeat");
    }

    this.current = {
      executionId,
      timestamp,
      updatedAt: this.clock()
    };

    return { ...this.current };
  }

  clear(executionId) {
    if (
      !this.current ||
      this.current.executionId !== executionId
    ) {
      return false;
    }

    this.current = null;
    return true;
  }

  inspect() {
    if (!this.current) {
      return {
        present: false,
        stale: true,
        ageMs: null
      };
    }

    const ageMs = Math.max(
      0,
      this.clock() - this.current.timestamp
    );

    return {
      present: true,
      executionId: this.current.executionId,
      timestamp: this.current.timestamp,
      ageMs,
      stale: ageMs > this.staleAfterMs
    };
  }
}
