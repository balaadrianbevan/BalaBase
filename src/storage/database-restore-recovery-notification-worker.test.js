
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION WORKER TESTS
 * Version: 1.1.0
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
  DatabaseRestoreRecoveryNotificationWorker
} from "./database-restore-recovery-notification-worker.js";

let passed = 0;

async function test(name, callback) {
  await callback();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

const directory = mkdtempSync(
  join(tmpdir(), "balabase-worker-test-")
);

try {
  const outbox =
    new DatabaseRestoreRecoveryNotificationOutbox({
      filePath: join(directory, "outbox.json")
    });

  await test("rejects a missing outbox", () => {
    assert.throws(
      () => new DatabaseRestoreRecoveryNotificationWorker({
        notifier: { notify: async () => {} }
      }),
      /valid notification outbox/
    );
  });

  await test("rejects a missing notifier", () => {
    assert.throws(
      () => new DatabaseRestoreRecoveryNotificationWorker({
        outbox
      }),
      /notifier with notify/
    );
  });

  await test("sends pending notifications", async () => {
    outbox.enqueue({
      dedupeKey: "worker-success",
      type: "recovery-alert",
      payload: { message: "Test success" }
    });

    const received = [];

    const worker =
      new DatabaseRestoreRecoveryNotificationWorker({
        outbox,
        notifier: {
          async notify(payload, metadata) {
            received.push({ payload, metadata });
          }
        }
      });

    const result = await worker.runOnce();

    assert.equal(result.sent, 1);
    assert.equal(result.failed, 0);
    assert.equal(received.length, 1);
    assert.equal(received[0].metadata.type, "recovery-alert");
    assert.match(
      received[0].metadata.idempotencyKey,
      /^[a-f0-9]{64}$/
    );

    const record = outbox.list().find(
      item => item.dedupeKey === "worker-success"
    );

    assert.equal(record.status, "sent");
  });

  await test("records provider failures", async () => {
    outbox.enqueue({
      dedupeKey: "worker-failure",
      type: "recovery-alert",
      payload: { message: "Test failure" }
    });

    const worker =
      new DatabaseRestoreRecoveryNotificationWorker({
        outbox,
        notifier: {
          async notify() {
            throw new Error("Provider unavailable");
          }
        }
      });

    const result = await worker.runOnce();

    assert.equal(result.failed, 1);

    const record = outbox.list().find(
      item => item.dedupeKey === "worker-failure"
    );

    assert.equal(record.status, "failed");
    assert.equal(record.lastError, "Provider unavailable");
    assert.equal(record.attempts, 1);
  });

  await test("does not automatically resend failed notifications", async () => {
    let calls = 0;

    const worker =
      new DatabaseRestoreRecoveryNotificationWorker({
        outbox,
        notifier: {
          async notify() {
            calls += 1;
          }
        }
      });

    const result = await worker.runOnce();

    assert.equal(result.examined, 0);
    assert.equal(calls, 0);
  });

  await test("retries only after explicit retry", async () => {
    const record = outbox.list().find(
      item => item.dedupeKey === "worker-failure"
    );

    outbox.retry(record.id);

    let calls = 0;

    const worker =
      new DatabaseRestoreRecoveryNotificationWorker({
        outbox,
        notifier: {
          async notify() {
            calls += 1;
          }
        }
      });

    const result = await worker.runOnce();

    assert.equal(result.sent, 1);
    assert.equal(calls, 1);

    const updated = outbox.getById(record.id);

    assert.equal(updated.status, "sent");
    assert.equal(updated.attempts, 2);
  });

  await test("respects the per-run processing limit", async () => {
    for (let index = 0; index < 3; index += 1) {
      outbox.enqueue({
        dedupeKey: `worker-limit-${index}`,
        type: "recovery-alert",
        payload: { index }
      });
    }

    const worker =
      new DatabaseRestoreRecoveryNotificationWorker({
        outbox,
        maxPerRun: 2,
        notifier: {
          async notify() {}
        }
      });

    const result = await worker.runOnce();

    assert.equal(result.examined, 2);
    assert.equal(result.sent, 2);
  });

  await test("does not mark sent when acknowledgement fails", async () => {
    const record = outbox.enqueue({
      dedupeKey: "worker-ack-failure",
      type: "recovery-alert",
      payload: { message: "Acknowledgement test" }
    }).notification;

    const failingOutbox = {
      // Keep this test isolated from pending records left by the
      // per-run-limit test above. Only the target notification may
      // be claimed in this acknowledgement-failure scenario.
      list: options =>
        outbox.list(options).filter(
          item => item.id === record.id
        ),
      claim: id => outbox.claim(id),
      markFailed: (id, error) => outbox.markFailed(id, error),
      markSent() {
        throw new Error("Disk unavailable");
      }
    };

    const worker =
      new DatabaseRestoreRecoveryNotificationWorker({
        outbox: failingOutbox,
        notifier: { async notify() {} }
      });

    const result = await worker.runOnce();

    assert.equal(result.uncertain, 1);
    assert.equal(
      result.results[0].status,
      "delivery-acknowledgement-uncertain"
    );

    assert.equal(
      outbox.getById(record.id).status,
      "processing"
    );
  });

  await test("records an audit event after successful delivery", async () => {
    // Use a dedicated outbox so pending records left by the
    // per-run-limit test cannot be included in this audit run.
    const auditOutbox =
      new DatabaseRestoreRecoveryNotificationOutbox({
        filePath: join(directory, "audit-outbox.json")
      });

    const record = auditOutbox.enqueue({
      dedupeKey: "worker-audit",
      type: "recovery-alert",
      payload: { message: "Audit test" }
    }).notification;

    const events = [];

    const worker =
      new DatabaseRestoreRecoveryNotificationWorker({
        outbox: auditOutbox,
        notifier: { async notify() {} },
        auditStore: {
          append(event) {
            events.push(event);
          }
        }
      });

    const result = await worker.runOnce();

    assert.equal(result.sent, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].operationId, record.id);
    assert.equal(events[0].outcome, "sent");
  });

  process.stdout.write(`\nPassed: ${passed}/8\n`);
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
