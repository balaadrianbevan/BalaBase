/*
 * BALABASE STAGE 16 INTEGRATION TESTS
 * Version: 1.0.0
 *
 * Tests ownership-controlled notification execution.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryNotificationWorker
} from "../../src/storage/database-restore-recovery-notification-worker.js";

import {
  DatabaseRestoreRecoveryNotificationWorkerCoordinator
} from "../../src/storage/database-restore-recovery-notification-worker-coordinator.js";

import {
  DatabaseRestoreRecoveryNotificationWorkerRunner
} from "../../src/storage/database-restore-recovery-notification-worker-runner.js";

import {
  DatabaseRestoreRecoveryOwnedNotificationOutbox
} from "../../src/storage/database-restore-recovery-owned-notification-outbox.js";

function createEnvironment() {
  let lockToken = null;
  const executions = new Map();

  const lock = {
    acquire() {
      if (lockToken !== null) {
        return {
          acquired: false,
          reason: "already-locked"
        };
      }

      lockToken = "stage-16-test-token";

      return {
        acquired: true,
        token: lockToken
      };
    },

    inspect() {
      return {
        exists: lockToken !== null,
        lock: lockToken === null
          ? null
          : { token: lockToken }
      };
    },

    release() {
      if (lockToken === null) {
        return { released: false };
      }

      lockToken = null;

      return { released: true };
    }
  };

  const executionStore = {
    start(record) {
      executions.set(record.executionId, {
        ...record,
        status: "running"
      });
    },

    finish(record) {
      const current = executions.get(record.executionId);

      if (!current || current.status !== "running") {
        throw new Error("Execution is not running");
      }

      const updated = {
        ...current,
        ...record
      };

      executions.set(record.executionId, updated);

      return updated;
    },

    getById(id) {
      return executions.get(id) ?? null;
    }
  };

  const heartbeat = {
    current: null,

    touch(record) {
      this.current = record;
      return record;
    },

    clear(id) {
      if (this.current?.executionId === id) {
        this.current = null;
      }

      return true;
    }
  };

  const coordinator =
    new DatabaseRestoreRecoveryNotificationWorkerCoordinator({
      lock,
      executionStore,
      heartbeat,
      authorizationAdapter: {
        async authorize() {
          return { authorized: true, authorizationId: "stage-16-auth" };
        }
      }
    });

  const records = [{
    id: "notification-1",
    dedupeKey: "dedupe-1",
    type: "test",
    payload: { message: "Test notification" },
    status: "pending",
    attempts: 0
  }];

  const rawOutbox = {
    list() {
      return records
        .filter(record => record.status === "pending")
        .map(record => ({ ...record }));
    },

    claim(id) {
      const record = records.find(item => item.id === id);

      if (!record || record.status !== "pending") {
        return { claimed: false };
      }

      record.status = "processing";
      record.attempts += 1;

      return {
        claimed: true,
        notification: { ...record }
      };
    },

    markSent(id) {
      const record = records.find(item => item.id === id);

      if (!record || record.status !== "processing") {
        throw new Error("Notification is not processing");
      }

      record.status = "sent";

      return { ...record };
    },

    markFailed(id, error) {
      const record = records.find(item => item.id === id);

      if (!record || record.status !== "processing") {
        throw new Error("Notification is not processing");
      }

      record.status = "failed";
      record.lastError = String(error);

      return { ...record };
    }
  };

  const outbox =
    new DatabaseRestoreRecoveryOwnedNotificationOutbox({
      outbox: rawOutbox,
      coordinator
    });

  const worker =
    new DatabaseRestoreRecoveryNotificationWorker({
      outbox,
      notifier: {
        async notify() {
          return { accepted: true };
        }
      }
    });

  const runner =
    new DatabaseRestoreRecoveryNotificationWorkerRunner({
      worker,
      coordinator
    });

  return {
    runner,
    worker,
    coordinator,
    executionStore,
    heartbeat,
    executions,
    records,
    lock
  };
}

test("runs notification delivery under exclusive ownership", async () => {
  const environment = createEnvironment();

  const result = await environment.runner.runOnce();

  assert.equal(result.started, true);
  assert.equal(result.sent, 1);
  assert.equal(result.uncertain, 0);

  assert.equal(
    environment.records[0].status,
    "sent"
  );

  assert.equal(
    environment.lock.inspect().exists,
    false
  );

  const execution = environment.executions.get(
    result.workerExecutionId
  );

  assert.equal(execution.status, "completed");
});

test("does not execute delivery when ownership is unavailable", async () => {
  const environment = createEnvironment();

  const first = await environment.coordinator.start();

  assert.equal(first.started, true);

  const competingCoordinator =
    new DatabaseRestoreRecoveryNotificationWorkerCoordinator({
      lock: environment.coordinator.lock,
      executionStore: environment.executionStore,
      heartbeat: environment.heartbeat,
      authorizationAdapter: {
        async authorize() {
          return { authorized: true, authorizationId: "stage-16-competing-auth" };
        }
      }
    });
  const competingRunner =
    new DatabaseRestoreRecoveryNotificationWorkerRunner({
      worker: environment.worker,
      coordinator: competingCoordinator
    });

  const second = await competingRunner.runOnce();

  assert.equal(second.started, false);
  assert.equal(
    environment.records[0].status,
    "pending"
  );

  environment.coordinator.finish({
    status: "stopped"
  });
});

test("rejects a worker with an independent lifecycle store", () => {
  const environment = createEnvironment();

  const worker = {
    executionStore: {},
    heartbeat: null,
    async runOnce() {
      return {};
    }
  };

  assert.throws(
    () =>
      new DatabaseRestoreRecoveryNotificationWorkerRunner({
        worker,
        coordinator: environment.coordinator
      }),
    /must be null/
  );
});

test("ownership-enforced outbox rejects operations without ownership", () => {
  const outbox =
    new DatabaseRestoreRecoveryOwnedNotificationOutbox({
      outbox: {
        list() {
          return [];
        },
        claim() {},
        markSent() {},
        markFailed() {}
      },
      coordinator: {
        assertOwnership() {
          throw new Error("Ownership unavailable");
        }
      }
    });

  assert.throws(
    () => outbox.list(),
    /Ownership unavailable/
  );
});