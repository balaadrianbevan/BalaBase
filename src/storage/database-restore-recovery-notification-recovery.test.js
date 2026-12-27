
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION RECOVERY TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreRecoveryNotificationOutbox
} from "./database-restore-recovery-notification-outbox.js";

import {
  DatabaseRestoreRecoveryCoordinatedOutbox
} from "./database-restore-recovery-coordinated-outbox.js";

import {
  DatabaseRestoreRecoveryNotificationRecovery
} from "./database-restore-recovery-notification-recovery.js";

let passed = 0;

function test(name, callback) {
  try {
    callback();
    passed += 1;
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${name}\n`);
    throw error;
  }
}

const directory = mkdtempSync(
  join(tmpdir(), "balabase-notification-recovery-test-")
);

try {
  const rawOutbox =
    new DatabaseRestoreRecoveryNotificationOutbox({
      filePath: join(directory, "outbox.json")
    });

  const coordinatedOutbox =
    new DatabaseRestoreRecoveryCoordinatedOutbox({
      outbox: rawOutbox,
      lockFilePath: join(directory, "outbox.lock")
    });

  const recovery =
    new DatabaseRestoreRecoveryNotificationRecovery({
      coordinatedOutbox
    });

  test("requires operator confirmation", () => {
    assert.throws(
      () =>
        recovery.recover({
          confirmed: false,
          operatorReference: "operator-review-001"
        }),
      /Operator confirmation is required/
    );
  });

  test("requires an operator reference", () => {
    assert.throws(
      () =>
        recovery.recover({
          confirmed: true
        }),
      /operatorReference is required/
    );
  });

  test("rejects an invalid age threshold", () => {
    assert.throws(
      () =>
        recovery.recover({
          confirmed: true,
          operatorReference: "operator-review-002",
          minimumAgeMs: 0
        }),
      /minimumAgeMs must be a positive safe integer/
    );
  });

  test("leaves recent processing notifications untouched", () => {
    const result = rawOutbox.enqueue({
      dedupeKey: "recovery-recent",
      type: "recovery-alert",
      payload: {}
    });

    coordinatedOutbox.claim(result.notification.id);

    const outcome = recovery.recover({
      confirmed: true,
      operatorReference: "operator-review-003",
      minimumAgeMs: 60_000
    });

    assert.equal(outcome.recovered, 0);
    assert.equal(
      coordinatedOutbox.getById(result.notification.id).status,
      "processing"
    );
  });

  test("recovers an old processing notification", () => {
    const result = rawOutbox.enqueue({
      dedupeKey: "recovery-old",
      type: "recovery-alert",
      payload: {}
    });

    coordinatedOutbox.claim(result.notification.id);

    const state = rawOutbox.getState();
    const record = state.notifications.find(
      item => item.id === result.notification.id
    );

    record.updatedAt = Date.now() - 120_000;
    rawOutbox.writeState(state);

    const outcome = recovery.recover({
      confirmed: true,
      operatorReference: "operator-review-004",
      minimumAgeMs: 60_000
    });

    assert.equal(outcome.recovered, 1);
    assert.equal(
      outcome.operatorReference,
      "operator-review-004"
    );

    assert.equal(
      coordinatedOutbox.getById(result.notification.id).status,
      "pending"
    );
  });

  test("reports recovery timestamp", () => {
    const result = recovery.recover({
      confirmed: true,
      operatorReference: "operator-review-005",
      minimumAgeMs: 60_000
    });

    assert.ok(Number.isFinite(result.recoveredAt));
  });

  process.stdout.write(`\nPassed: ${passed}/6\n`);
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
