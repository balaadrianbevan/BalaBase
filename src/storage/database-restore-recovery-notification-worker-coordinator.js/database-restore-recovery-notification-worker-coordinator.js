
/*
 * BALABASE NOTIFICATION WORKER COORDINATOR
 * Version: 1.1.0
 *
 * Requires trusted authorization before acquiring
 * exclusive worker execution ownership.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

export class DatabaseRestoreRecoveryNotificationWorkerCoordinator {
  constructor(options = {}) {
    const { lock, executionStore, heartbeat, authorizationAdapter } =
      options;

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

    if (
      !authorizationAdapter ||
      typeof authorizationAdapter.authorize !== "function"
    ) {
      throw new TypeError("Trusted authorization adapter required");
    }

    this.lock = lock;
    this.executionStore = executionStore;
    this.heartbeat = heartbeat;
    this.authorizationAdapter = authorizationAdapter;
    this.current = null;
  }

  async start(options = {}) {
    if (this.current) {
      throw new Error("This coordinator already owns an execution");
    }

    const authorization =
      await this.authorizationAdapter.authorize({
        principalId: options.principalId,
        resourceId: options.resourceId,
        operatorReference: options.operatorReference
      });

    if (!authorization || authorization.authorized !== true) {
      throw new Error("Worker authorization denied");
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
    let executionStarted = false;
    let heartbeatStarted = false;

    try {
      this.executionStore.start({
        executionId,
        startedAt,
        processId: process.pid,
        principalId: options.principalId,
        authorizationId: authorization.authorizationId
      });

      executionStarted = true;

      this.heartbeat.touch({
        executionId,
        timestamp: startedAt
      });

      heartbeatStarted = true;

      this.current = {
        executionId,
        token: acquired.token,
        startedAt,
        authorizationId: authorization.authorizationId
      };

      return {
        started: true,
        executionId,
        startedAt
      };
    } catch (error) {
      const cleanupErrors = [];

      if (heartbeatStarted) {
        try {
          this.heartbeat.clear(executionId);
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }

      if (executionStarted) {
        try {
          this.executionStore.finish({
            executionId,
            status: "failed",
            finishedAt: Date.now(),
            error: "Worker startup failed"
          });
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }

      try {
        this.lock.release();
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }

      if (cleanupErrors.length) {
        throw new AggregateError(
          [error, ...cleanupErrors],
          "Worker startup and cleanup failed"
        );
      }

      throw error;
    }
  }

  assertOwnership() {
    if (!this.current) {
      throw new Error("Worker does not own an execution");
    }

    const inspected = this.lock.inspect();

    if (
      !inspected ||
      !inspected.exists ||
      !inspected.lock ||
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
      executionId: this.current.executionId,
      authorizationId: this.current.authorizationId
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

    if (!released || released.released !== true) {
      throw new Error(
        "Worker execution finished but lock release failed"
      );
    }

    this.current = null;

    return result;
  }
}
