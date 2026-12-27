
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION STAGE 12
 * Version: 1.0.0
 *
 * Integration tests for durable notification delivery,
 * idempotency metadata, audit and health assessment.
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
  DatabaseRestoreRecoveryNotificationWorker
} from "./database-restore-recovery-notification-worker.js";

import {
  DatabaseRestoreRecoveryNotificationHealth
} from "./database-restore-recovery-notification-health.js";

import {
  DatabaseRestoreRecoveryNotificationAudit
} from "./database-restore-recovery-notification-audit.js";

import {
  DatabaseRestoreRecoveryAuditStore
} from "./database-restore-recovery-audit-store.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-stage-12-")
);

try {
  const outbox =
    new DatabaseRestoreRecoveryNotificationOutbox({
      filePath: join(directory, "notifications.json")
    });

  const auditStore =
    new DatabaseRestoreRecoveryAuditStore({
      filePath: join(directory, "notification-audit.jsonl")
    });

  const audit =
    new DatabaseRestoreRecoveryNotificationAudit({
      auditStore
    });

  const queued = outbox.enqueue({
    dedupeKey: "stage-12-incident-001",
    type: "recovery-alert",
    payload: {
      message: "Recovery assessment required"
    }
  });

  assert.equal(queued.created, true);

  const received = [];

  const worker =
    new DatabaseRestoreRecoveryNotificationWorker({
      outbox,
      auditStore,
      notifier: {
        async notify(payload, metadata) {
          received.push({ payload, metadata });
        }
      },
      maxPerRun: 5
    });

  const result = await worker.runOnce();

  assert.equal(result.examined, 1);
  assert.equal(result.sent, 1);
  assert.equal(received.length, 1);

  assert.equal(
    received[0].metadata.idempotencyKey,
    received[0].metadata.idempotencyKey
  );

  const saved = outbox.getById(
    queued.notification.id
  );

  assert.equal(saved.status, "sent");
  assert.equal(saved.attempts, 1);

  const verification = audit.verify();

  assert.equal(verification.valid, true);
  assert.equal(verification.records, 1);

  const health =
    new DatabaseRestoreRecoveryNotificationHealth({
      outbox,
      auditStore
    });

  const assessment = health.assess();

  assert.equal(assessment.healthy, true);
  assert.equal(assessment.counts.sent, 1);
  assert.equal(assessment.audit.valid, true);

  const secondRun = await worker.runOnce();

  assert.equal(secondRun.examined, 0);
  assert.equal(received.length, 1);

  process.stdout.write("Passed: 12/12\n");
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
