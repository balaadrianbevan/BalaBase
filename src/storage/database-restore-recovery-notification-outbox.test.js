
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION OUTBOX TESTS
 * Version: 1.1.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreRecoveryNotificationOutbox
} from "./database-restore-recovery-notification-outbox.js";

let passed = 0;

function test(name, callback) {
  callback();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

const directory = mkdtempSync(
  join(tmpdir(), "balabase-outbox-test-")
);

const filePath = join(directory, "outbox.json");

try {
  const outbox =
    new DatabaseRestoreRecoveryNotificationOutbox({
      filePath
    });

  test("creates an empty outbox", () => {
    assert.deepEqual(outbox.getState(), {
      version: 1,
      notifications: []
    });
  });

  test("enqueues a notification", () => {
    const result = outbox.enqueue({
      dedupeKey: "incident-001",
      type: "recovery-alert",
      payload: { message: "Recovery assessment required" }
    });

    assert.equal(result.created, true);
    assert.equal(result.notification.status, "pending");
  });

  test("deduplicates an existing notification", () => {
    const result = outbox.enqueue({
      dedupeKey: "incident-001",
      type: "recovery-alert",
      payload: { message: "Duplicate" }
    });

    assert.equal(result.created, false);
    assert.equal(outbox.list().length, 1);
  });

  test("claims a pending notification once", () => {
    const record = outbox.list()[0];

    const first = outbox.claim(record.id);
    const second = outbox.claim(record.id);

    assert.equal(first.claimed, true);
    assert.equal(first.notification.status, "processing");
    assert.equal(second.claimed, false);
  });

  test("marks a processing notification as sent", () => {
    const record = outbox.list()[0];
    const sent = outbox.markSent(record.id);

    assert.equal(sent.status, "sent");
    assert.ok(sent.sentAt > 0);
  });

  test("persists notifications across instances", () => {
    const reopened =
      new DatabaseRestoreRecoveryNotificationOutbox({
        filePath
      });

    assert.equal(reopened.list()[0].status, "sent");
  });

  test("rejects invalid status filters", () => {
    assert.throws(
      () => outbox.list({ status: "unknown" }),
      /Invalid notification status filter/
    );
  });

  test("rejects malformed existing state", () => {
    const badPath = join(directory, "invalid.json");

    writeFileSync(
      badPath,
      JSON.stringify({
        version: 99,
        notifications: []
      })
    );

    assert.throws(
      () => new DatabaseRestoreRecoveryNotificationOutbox({
        filePath: badPath
      }),
      /Notification outbox state is invalid/
    );
  });

  test("removes sent notifications when requested", () => {
    const removed = outbox.removeSent({
      olderThanMs: 0
    });

    assert.equal(removed, 1);
    assert.equal(outbox.list().length, 0);
  });

  test("rejects invalid retry transitions", () => {
    const result = outbox.enqueue({
      dedupeKey: "incident-002",
      type: "recovery-alert",
      payload: { message: "Retry transition test" }
    });

    assert.throws(
      () => outbox.retry(result.notification.id),
      /Only failed notifications can be retried/
    );
  });

  test("returns the oldest records first when limited", () => {
    const orderedOutbox =
      new DatabaseRestoreRecoveryNotificationOutbox({
        filePath: join(directory, "ordered-outbox.json")
      });

    const first = orderedOutbox.enqueue({
      dedupeKey: "limit-first",
      type: "test",
      payload: { index: 1 }
    }).notification;

    orderedOutbox.enqueue({
      dedupeKey: "limit-second",
      type: "test",
      payload: { index: 2 }
    });

    const result = orderedOutbox.list({
      status: "pending",
      limit: 1
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].id, first.id);
  });

  test("rejects non-JSON payload values", () => {
    assert.throws(
      () => outbox.enqueue({
        dedupeKey: "invalid-payload",
        type: "test",
        payload: { value: 1n }
      }),
      /JSON serializable/
    );
  });

  process.stdout.write(`\nPassed: ${passed}/12\n`);
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
