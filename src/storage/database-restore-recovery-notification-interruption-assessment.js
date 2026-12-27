
/*
 * BALABASE NOTIFICATION WORKER INTERRUPTION ASSESSMENT
 * Version: 1.0.0
 *
 * Read-only assessment of unfinished worker executions.
 *
 * Does not release locks or recover notifications.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationInterruptionAssessment {
  constructor(options = {}) {
    const {
      executionStore,
      heartbeat,
      staleAfterMs = 60_000,
      clock = Date.now
    } = options;

    if (!executionStore || typeof executionStore.list !== "function") {
      throw new TypeError("A valid execution store is required");
    }

    if (!heartbeat || typeof heartbeat.inspect !== "function") {
      throw new TypeError("A valid heartbeat is required");
    }

    if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs < 1) {
      throw new RangeError("staleAfterMs must be positive");
    }

    this.executionStore = executionStore;
    this.heartbeat = heartbeat;
    this.staleAfterMs = staleAfterMs;
    this.clock = clock;
  }

  assess() {
    const records = this.executionStore.list(
      Number.MAX_SAFE_INTEGER
    );

    const heartbeat = this.heartbeat.inspect();
    const now = this.clock();

    const unfinished = records
      .filter(record => record.status === "running")
      .map(record => {
        const ageMs = Math.max(0, now - record.updatedAt);

        return {
          executionId: record.executionId,
          processId: record.processId,
          ageMs,
          stale: ageMs > this.staleAfterMs,
          heartbeatMatches:
            heartbeat.present &&
            heartbeat.executionId === record.executionId
        };
      });

    return {
      unfinished,
      totalUnfinished: unfinished.length,
      potentiallyInterrupted: unfinished.filter(
        item => item.stale || !item.heartbeatMatches
      ).length,
      heartbeat,
      assessedAt: now,
      readOnly: true
    };
  }
}
