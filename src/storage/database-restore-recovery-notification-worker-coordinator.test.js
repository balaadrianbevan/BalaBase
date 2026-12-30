
/*
 * BALABASE NOTIFICATION WORKER COORDINATOR TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js";

import {
  DatabaseRestoreRecoveryNotificationExecutionStore
} from "./database-restore-recovery-notification-execution-store.js";

import {
  DatabaseRestoreRecoveryNotificationHeartbeat
} from "./database-restore-recovery-notification-heartbeat.js";

import {
  DatabaseRestoreRecoveryNotificationWorkerCoordinator
} from "./database-restore-recovery-notification-worker-coordinator.js";

function fixture() {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-worker-coordinator-")
  );

  const executionStore =
    new DatabaseRestoreRecoveryNotificationExecutionStore({
      filePath: join(directory, "executions.json")
    });

  const heartbeat =
    new DatabaseRestoreRecoveryNotificationHeartbeat();

  const lock = new DatabaseRestoreRecoveryIncidentLock({
    filePath: join(directory, "worker.lock")
  });

  const coordinator =
    new DatabaseRestoreRecoveryNotificationWorkerCoordinator({
      lock,
      executionStore,
      heartbeat,
      authorizationAdapter: {
        authorize: async () => ({
          authorized: true,
          authorizationId: "test-worker-authorization"
        })
      }
    });

  return {
    directory,
    coordinator,
    executionStore,
    heartbeat,
    lock
  };
}

test("starts and finishes a coordinated execution", async () => {
  const f = fixture();

  try {
    const started = await f.coordinator.start({ principalId: "worker-1", resourceId: "notification-queue-1", operatorReference: "worker-coordinator-test" });

    assert.equal(started.started, true);

    const ownership = f.coordinator.assertOwnership();

    assert.equal(ownership.owned, true);

    const finished = f.coordinator.finish();

    assert.equal(finished.status, "completed");
    assert.equal(f.lock.inspect().exists, false);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("rejects a second coordinator while lock is held", async () => {
  const f = fixture();

  try {
    const first = await f.coordinator.start({ principalId: "worker-1", resourceId: "notification-queue-1", operatorReference: "worker-coordinator-test" });

    const second = new DatabaseRestoreRecoveryNotificationWorkerCoordinator({
      lock: new DatabaseRestoreRecoveryIncidentLock({
        filePath: join(f.directory, "worker.lock")
      }),
      executionStore: f.executionStore,
      heartbeat: f.heartbeat,
      authorizationAdapter: {
        authorize: async () => ({
          authorized: true,
          authorizationId: "test-worker-authorization"
        })
      }
    });

    assert.equal(first.started, true);
    assert.equal((await second.start({ principalId: "worker-2", resourceId: "notification-queue-1", operatorReference: "worker-coordinator-test-2" })).started, false);

    f.coordinator.finish();
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("rejects ownership verification without an active execution", async () => {
  const f = fixture();

  try {
    assert.throws(
      () => f.coordinator.assertOwnership(),
      /does not own/
    );
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("updates heartbeat while ownership is held", async () => {
  const f = fixture();

  try {
    const started = await f.coordinator.start({ principalId: "worker-1", resourceId: "notification-queue-1", operatorReference: "worker-coordinator-test" });

    f.coordinator.touch();

    assert.equal(
      f.heartbeat.inspect().executionId,
      started.executionId
    );

    f.coordinator.finish();
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});