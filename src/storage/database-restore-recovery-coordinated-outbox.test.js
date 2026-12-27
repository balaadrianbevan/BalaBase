
/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATED OUTBOX TESTS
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
  join(tmpdir(), "balabase-coordinated-outbox-test-")
);

try {
  const rawOutbox =
    new DatabaseRestoreRecoveryNotificationOutbox({
      filePath: join(directory, "outbox.json")
    });

  const outbox =
    new DatabaseRestoreRecoveryCoordinatedOutbox({
      outbox: rawOutbox,
      lockFilePath: join(directory, "outbox.lock")
    });

  test("enqueues using coordinated writes", () => {
    const result = outbox.enqueue({
      dedupeKey: "coordinated-001",
      type: "recovery-alert",
      payload: { message: "Test" }
    });

    assert.equal(result.created, true);
    assert.equal(outbox.list().length, 1);
  });

  test("claims a notification using the lock", () => {
    const record = outbox.list()[0];

    const result = outbox.claim(record.id);

    assert.equal(result.claimed, true);
    assert.equal(result.notification.status, "processing");
  });

  test("rejects mutation while another lock exists", () => {
    const lockPath = join(directory, "outbox.lock");

    const lockOwner = {
      acquire() {
        return true;
      }
    };

    assert.ok(lockOwner);

    const otherLock =
      new (awaitImportLock())({
        filePath: lockPath
      });

    otherLock.acquire();

    assert.throws(
      () =>
        outbox.enqueue({
          dedupeKey: "blocked-001",
          type: "recovery-alert",
          payload: {}
        }),
      error => error.code === "BALABASE_OUTBOX_LOCKED"
    );

    otherLock.release();
  });

  test("marks a claimed notification as sent", () => {
    const record = outbox.list()[0];

    const result = outbox.markSent(record.id);

    assert.equal(result.status, "sent");
  });

  test("rejects recovery without confirmation", () => {
    assert.throws(
      () =>
        outbox.recoverAbandonedProcessing({
          confirmed: false
        }),
      /Explicit confirmation is required/
    );
  });

  test("does not recover recent processing notifications", () => {
    const result = outbox.enqueue({
      dedupeKey: "recent-processing",
      type: "recovery-alert",
      payload: {}
    });

    outbox.claim(result.notification.id);

    const recovery =
      outbox.recoverAbandonedProcessing({
        confirmed: true,
        operatorReference: "test-operator",
        minimumAgeMs: 60_000
      });

    assert.equal(recovery.recovered, 0);
  });

  test("recovers old processing notifications after confirmation", () => {
    const result = outbox.enqueue({
      dedupeKey: "old-processing",
      type: "recovery-alert",
      payload: {}
    });

    outbox.claim(result.notification.id);

    const state = rawOutbox.getState();
    const record = state.notifications.find(
      item => item.id === result.notification.id
    );

    record.updatedAt = Date.now() - 120_000;
    rawOutbox.writeState(state);

    const recovery =
      outbox.recoverAbandonedProcessing({
        confirmed: true,
        operatorReference: "test-operator",
        minimumAgeMs: 60_000
      });

    assert.equal(recovery.recovered, 1);
    const recoveredNotification =
      outbox.getById(result.notification.id);

    // Recovery deliberately requires manual review instead of
    // re-queueing a possibly already-delivered notification.
    assert.equal(recoveredNotification.status, "failed");
    assert.match(
      recoveredNotification.lastError,
      /Processing interrupted/
    );
  });

  process.stdout.write(`\nPassed: ${passed}/7\n`);
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}

function awaitImportLock() {
  return DatabaseRestoreRecoveryIncidentLock;
}

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js";
