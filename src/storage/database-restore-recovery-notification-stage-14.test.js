
/*
 * BALABASE NOTIFICATION STAGE 14 INTEGRATION TESTS
 * Version: 1.0.0
 *
 * Tests worker ownership, interruption evidence and
 * explicit shutdown behavior.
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

import {
  DatabaseRestoreRecoveryNotificationWorkerShutdown
} from "./database-restore-recovery-notification-worker-shutdown.js";

import {
  DatabaseRestoreRecoveryNotificationInterruptionAssessment
} from "./database-restore-recovery-notification-interruption-assessment.js";

import {
  DatabaseRestoreRecoveryNotificationRecoverySafety
} from "./database-restore-recovery-notification-recovery-safety.js";

function setup() {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-stage14-")
  );

  const executionStore =
    new DatabaseRestoreRecoveryNotificationExecutionStore({
      filePath: join(directory, "executions.json")
    });

  const heartbeat =
    new DatabaseRestoreRecoveryNotificationHeartbeat({
      staleAfterMs: 1000
    });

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
    executionStore,
    heartbeat,
    lock,
    coordinator
  };
}

test("shutdown records a stopped execution and releases ownership", async () => {
  const f = setup();

  try {
    const started = await f.coordinator.start({ principalId: "worker-1", resourceId: "notification-queue-1", operatorReference: "stage14-test" });

    const shutdown =
      new DatabaseRestoreRecoveryNotificationWorkerShutdown({
        coordinator: f.coordinator
      });

    const result = shutdown.shutdown();

    assert.equal(result.executionId, started.executionId);
    assert.equal(result.status, "stopped");
    assert.equal(f.lock.inspect().exists, false);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("interruption assessment is read-only", async () => {
  const f = setup();

  try {
    await f.coordinator.start({ principalId: "worker-1", resourceId: "notification-queue-1", operatorReference: "stage14-test" });

    const assessor =
      new DatabaseRestoreRecoveryNotificationInterruptionAssessment({
        executionStore: f.executionStore,
        heartbeat: f.heartbeat,
        staleAfterMs: 1000
      });

    const assessment = assessor.assess();

    assert.equal(assessment.totalUnfinished, 1);
    assert.equal(assessment.readOnly, true);
    assert.equal(
      f.executionStore.latest().status,
      "running"
    );

    f.coordinator.finish();
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("recovery safety refuses consideration while worker lock exists", async () => {
  const f = setup();

  try {
    await f.coordinator.start({ principalId: "worker-1", resourceId: "notification-queue-1", operatorReference: "stage14-test" });

    const assessor =
      new DatabaseRestoreRecoveryNotificationRecoverySafety({
        lock: f.lock,
        executionStore: f.executionStore,
        heartbeat: f.heartbeat
      });

    const assessment = assessor.assess();

    assert.equal(assessment.safeToConsiderRecovery, false);
    assert.equal(assessment.automaticRecoveryAllowed, false);

    f.coordinator.finish();
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("recovery safety requires operator review even when no worker is active", async () => {
  const f = setup();

  try {
    const assessor =
      new DatabaseRestoreRecoveryNotificationRecoverySafety({
        lock: f.lock,
        executionStore: f.executionStore,
        heartbeat: f.heartbeat
      });

    const assessment = assessor.assess();

    assert.equal(assessment.safeToConsiderRecovery, true);
    assert.equal(assessment.requiresOperatorReview, true);
    assert.equal(assessment.automaticRecoveryAllowed, false);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});