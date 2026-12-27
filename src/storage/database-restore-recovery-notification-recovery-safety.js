
/*
 * BALABASE NOTIFICATION RECOVERY SAFETY ASSESSMENT
 * Version: 1.0.0
 *
 * Evaluates evidence before an operator considers recovery.
 *
 * Does not perform recovery or retry notifications.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationRecoverySafety {
  constructor(options = {}) {
    const {
      lock,
      executionStore,
      heartbeat,
      processInspector = null
    } = options;

    if (!lock || typeof lock.inspect !== "function") {
      throw new TypeError("A valid lock is required");
    }

    if (
      !executionStore ||
      typeof executionStore.list !== "function"
    ) {
      throw new TypeError("A valid execution store is required");
    }

    if (!heartbeat || typeof heartbeat.inspect !== "function") {
      throw new TypeError("A valid heartbeat is required");
    }

    if (
      processInspector !== null &&
      typeof processInspector.isAlive !== "function"
    ) {
      throw new TypeError("processInspector must provide isAlive()");
    }

    this.lock = lock;
    this.executionStore = executionStore;
    this.heartbeat = heartbeat;
    this.processInspector = processInspector;
  }

  assess() {
    const lock = this.lock.inspect();
    const heartbeat = this.heartbeat.inspect();

    const records = this.executionStore.list(
      Number.MAX_SAFE_INTEGER
    );

    const running = records.filter(
      item => item.status === "running"
    );

    const processEvidence = running.map(record => ({
      executionId: record.executionId,
      processId: record.processId,
      processAlive: this.processInspector
        ? this.processInspector.isAlive(record.processId) === true
        : null
    }));

    const activeProcessDetected = processEvidence.some(
      item => item.processAlive === true
    );

    const heartbeatMatchesRunningExecution =
      heartbeat.present &&
      running.some(
        item => item.executionId === heartbeat.executionId
      );

    const safeToConsiderRecovery =
      !activeProcessDetected &&
      running.length === 0 &&
      !heartbeatMatchesRunningExecution &&
      !lock.exists;

    return {
      safeToConsiderRecovery,
      requiresOperatorReview: true,
      automaticRecoveryAllowed: false,
      lockExists: lock.exists,
      runningExecutions: running.length,
      heartbeatMatchesRunningExecution,
      processEvidence,
      assessedAt: Date.now()
    };
  }
}
