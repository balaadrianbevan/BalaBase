
/*
 * BALABASE NOTIFICATION WORKER OWNERSHIP
 * Version: 1.0.0
 *
 * Read-only verification of worker ownership evidence.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationWorkerOwnership {
  constructor(options = {}) {
    const { lock, executionStore } = options;

    if (!lock || typeof lock.inspect !== "function") {
      throw new TypeError("A valid lock is required");
    }

    if (
      !executionStore ||
      typeof executionStore.getById !== "function"
    ) {
      throw new TypeError("A valid execution store is required");
    }

    this.lock = lock;
    this.executionStore = executionStore;
  }

  verify(executionId) {
    if (
      typeof executionId !== "string" ||
      executionId.trim().length === 0
    ) {
      throw new TypeError("executionId is required");
    }

    const inspected = this.lock.inspect();

    if (!inspected.exists) {
      return {
        owned: false,
        reason: "lock-not-present"
      };
    }

    const execution = this.executionStore.getById(executionId);

    if (!execution) {
      return {
        owned: false,
        reason: "execution-not-found"
      };
    }

    if (execution.status !== "running") {
      return {
        owned: false,
        reason: "execution-not-running"
      };
    }

    return {
      owned: true,
      executionId,
      processId: execution.processId,
      lockPid: inspected.lock.pid,
      startedAt: execution.startedAt
    };
  }
}
