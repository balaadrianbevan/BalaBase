
/*
 * BALABASE DATABASE RESTORE RECOVERY ALERT OUTBOX NOTIFIER TESTS
 * Version: 1.0.1
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreRecoveryNotificationOutbox
} from "./database-restore-recovery-notification-outbox.js";

import {
  DatabaseRestoreRecoveryCoordinatedOutbox
} from "./database-restore-recovery-coordinated-outbox.js";

import {
  DatabaseRestoreRecoveryAlertOutboxNotifier
} from "./database-restore-recovery-alert-outbox-notifier.js";

let passed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed += 1;
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${name}\n`);
    throw error;
  }
}

const directory = mkdtempSync(
  join(tmpdir(), "balabase-alert-outbox-test-")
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

  const notifier =
    new DatabaseRestoreRecoveryAlertOutboxNotifier({
      outbox: coordinatedOutbox
    });

  await test("queues an alert notification", async () => {
    const result = await notifier.notify(
      { message: "Recovery requires attention" },
      {
        id: "incident-100",
        type: "recovery-alert",
        attempt: 1
      }
    );

    assert.equal(result.queued, true);
    assert.equal(result.created, true);
    assert.equal(coordinatedOutbox.list().length, 1);
  });

  await test("uses metadata ID for deduplication", async () => {
    const result = await notifier.notify(
      { message: "Repeated alert" },
      {
        id: "incident-100",
        type: "recovery-alert"
      }
    );

    assert.equal(result.created, false);
    assert.equal(coordinatedOutbox.list().length, 1);
  });

  await test("preserves notification metadata in payload", async () => {
    const record = coordinatedOutbox.list()[0];

    assert.equal(
      record.payload.notificationMetadata.id,
      "incident-100"
    );

    assert.equal(
      record.payload.notificationMetadata.type,
      "recovery-alert"
    );
  });

  await test("rejects invalid payloads", async () => {
    await assert.rejects(
      () => notifier.notify(null, { id: "incident-101" }),
      /payload must be an object/
    );
  });

  await test("rejects missing deduplication metadata", async () => {
    await assert.rejects(
      () => notifier.notify({ message: "Missing ID" }, {}),
      /deduplication key or ID/
    );
  });

  await test("supports an explicit deduplication key", async () => {
    const result = await notifier.notify(
      { message: "Explicit key" },
      {
        dedupeKey: "explicit-incident-key",
        type: "recovery-alert"
      }
    );

    assert.equal(result.created, true);
    assert.equal(
      result.dedupeKey,
      "explicit-incident-key"
    );
  });

  process.stdout.write(`\nPassed: ${passed}/6\n`);
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
