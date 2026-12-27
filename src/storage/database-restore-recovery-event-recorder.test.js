
/*
 * BALABASE DATABASE RESTORE RECOVERY EVENT RECORDER TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryEventRecorder
} from "./database-restore-recovery-event-recorder.js";

function fixture() {
  const records = [];

  return {
    records,
    recorder: new DatabaseRestoreRecoveryEventRecorder({
      auditStore: {
        append(record) {
          records.push(record);
          return record;
        }
      }
    })
  };
}

function test(name, callback) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

test("records an allowed recovery event", () => {
  const { recorder, records } = fixture();

  recorder.record({
    eventType: "recovery-health-degraded",
    operationId: "operation-1",
    outcome: "degraded"
  });

  assert.equal(records.length, 1);
  assert.equal(
    records[0].eventType,
    "recovery-health-degraded"
  );
});

test("passes evidence references to audit store", () => {
  const { recorder, records } = fixture();

  recorder.record({
    eventType: "restore-verification-failed",
    operationId: "operation-2",
    outcome: "failed",
    evidenceReference: "verification:failed"
  });

  assert.equal(
    records[0].evidenceReference,
    "verification:failed"
  );
});

test("rejects unsupported event types", () => {
  const { recorder } = fixture();

  assert.throws(
    () => recorder.record({
      eventType: "unknown-event",
      operationId: "operation-3",
      outcome: "failed"
    }),
    /Unsupported/
  );
});

test("requires operation identifier", () => {
  const { recorder } = fixture();

  assert.throws(
    () => recorder.record({
      eventType: "recovery-health-degraded",
      outcome: "degraded"
    }),
    /operationId/
  );
});

test("rejects invalid details", () => {
  const { recorder } = fixture();

  assert.throws(
    () => recorder.record({
      eventType: "recovery-health-degraded",
      operationId: "operation-4",
      outcome: "degraded",
      details: []
    }),
    /details/
  );
});

process.stdout.write(
  "\nEvent recorder tests passed: 5\n"
);
