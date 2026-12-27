
/*
 * BALABASE NOTIFICATION HEALTH TESTS
 * Version: 1.0.0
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
  DatabaseRestoreRecoveryNotificationHealth
} from "./database-restore-recovery-notification-health.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-notification-health-")
);

try {
  const outbox =
    new DatabaseRestoreRecoveryNotificationOutbox({
      filePath: join(directory, "outbox.json")
    });

  const health =
    new DatabaseRestoreRecoveryNotificationHealth({
      outbox
    });

  const empty = health.assess();

  assert.equal(empty.healthy, true);
  assert.equal(empty.total, 0);
  assert.equal(empty.counts.pending, 0);

  outbox.enqueue({
    dedupeKey: "health-pending",
    type: "test",
    payload: { message: "Pending" }
  });

  const pending = health.assess();

  assert.equal(pending.total, 1);
  assert.equal(pending.counts.pending, 1);

  const record = outbox.list()[0];
  outbox.claim(record.id);

  const processing = health.assess();

  assert.equal(processing.counts.processing, 1);

  const auditFailure =
    new DatabaseRestoreRecoveryNotificationHealth({
      outbox,
      auditStore: {
        verify() {
          return {
            valid: false,
            records: 2,
            reason: "Test integrity failure"
          };
        }
      }
    });

  const failed = auditFailure.assess();

  assert.equal(failed.healthy, false);
  assert.equal(failed.status, "audit-integrity-failure");
  assert.equal(failed.audit.valid, false);

  process.stdout.write("Passed: 4/4\n");
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
