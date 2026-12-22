
/*
 * BALABASE NOTIFICATION WORKER COORDINATOR
 * Version: 1.0.0
 *
 * Coordinates exclusive worker execution through
 * the incident lock and execution store.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

export class DatabaseRestoreRecoveryNotificationWorkerCoordinator {
  constructor(options = {}) {
    const {
      lock,
      executionStore,
      heartbeat
    } = options;

    if (
      !lock ||
      typeof lock.acquire !== "function" ||
      typeof lock.release !== "function" ||
      typeof lock.inspect !== "function"
    ) {
      throw new TypeError("A valid incident lock is required");
    }

    if (
      !executionStore ||
      typeof executionStore.start !== "function" ||
      typeof executionStore.finish !== "function" ||
      typeof executionStore.getById !== "function"
    ) {
      throw new TypeError("A valid execution store is required");
    }

    if (
      !heartbeat ||
      typeof heartbeat.touch !== "function" ||
      typeof heartbeat.clear !== "function"
    ) {
      throw new TypeError("A valid heartbeat is required");
    }

    this.lock = lock;
    this.executionStore = executionStore;
    this.heartbeat = heartbeat;
    this.current = null;
  }

  start() {
    if (this.current) {
      throw new Error("This coordinator already owns an execution");
    }

    const acquired = this.lock.acquire();

    if (!acquired.acquired) {
      return {
        started: false,
        reason: acquired.reason
      };
    }

    const executionId = randomUUID();
    const startedAt = Date.now();

    try {
      this.executionStore.start({
        executionId,
        startedAt,
        processId: process.pid
      });

      this.heartbeat.touch({
        executionId,
        timestamp: startedAt
      });

      this.current = {
        executionId,
        token: acquired.token,
        startedAt
      };

      return {
        started: true,
        executionId,
        startedAt
      };
    } catch (error) {
      try {
        this.lock.release();
      } catch {}

      throw error;
    }
  }

  assertOwnership() {
    if (!this.current) {
      throw new Error("Worker does not own an execution");
    }

    const inspected = this.lock.inspect();

    if (
      !inspected.exists ||
      inspected.lock.token !== this.current.token
    ) {
      throw new Error("Worker ownership verification failed");
    }

    const execution = this.executionStore.getById(
      this.current.executionId
    );

    if (!execution || execution.status !== "running") {
      throw new Error("Worker execution is no longer active");
    }

    return {
      owned: true,
      executionId: this.current.executionId
    };
  }

  touch() {
    this.assertOwnership();

    return this.heartbeat.touch({
      executionId: this.current.executionId,
      timestamp: Date.now()
    });
  }

  finish(options = {}) {
    this.assertOwnership();

    const status = options.status ?? "completed";

    if (!["completed", "failed", "stopped"].includes(status)) {
      throw new TypeError("Invalid worker terminal status");
    }

    const executionId = this.current.executionId;

    const result = this.executionStore.finish({
      executionId,
      status,
      finishedAt: Date.now(),
      error: options.error ?? null
    });

    this.heartbeat.clear(executionId);

    const released = this.lock.release();

    this.current = null;

    if (!released.released) {
      throw new Error("Worker execution finished but lock release failed");
    }

    return result;
  }
}
