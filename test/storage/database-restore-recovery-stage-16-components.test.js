/*
 * BALABASE STAGE 16 COMPONENT TESTS
 * Version: 1.0.0
 *
 * Tests lifecycle, heartbeat, batch validation,
 * recovery governance and delivery evidence.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryWorkerLifecycleVerifier
} from "../../src/storage/database-restore-recovery-worker-lifecycle-verifier.js";

import {
  DatabaseRestoreRecoveryWorkerHeartbeatAssessor
} from "../../src/storage/database-restore-recovery-worker-heartbeat-assessor.js";

import {
  DatabaseRestoreRecoveryNotificationBatchValidator
} from "../../src/storage/database-restore-recovery-notification-batch-validator.js";

import {
  DatabaseRestoreRecoveryNotificationSummaryBuilder
} from "../../src/storage/database-restore-recovery-notification-summary-builder.js";

import {
  DatabaseRestoreRecoveryExecutionGate
} from "../../src/storage/database-restore-recovery-execution-gate.js";

import {
  DatabaseRestoreRecoveryDeliveryEvidenceRecorder
} from "../../src/storage/database-restore-recovery-delivery-evidence-recorder.js";

test("lifecycle verifier accepts consistent active execution", () => {
  const verifier =
    new DatabaseRestoreRecoveryWorkerLifecycleVerifier();

  const result = verifier.verify({
    execution: {
      executionId: "execution-1",
      status: "running"
    },
    heartbeat: {
      executionId: "execution-1"
    },
    lock: {
      exists: true
    }
  });

  assert.equal(result.valid, true);
});

test("lifecycle verifier detects missing active lock", () => {
  const verifier =
    new DatabaseRestoreRecoveryWorkerLifecycleVerifier();

  const result = verifier.verify({
    execution: {
      executionId: "execution-1",
      status: "running"
    },
    heartbeat: {
      executionId: "execution-1"
    },
    lock: {
      exists: false
    }
  });

  assert.equal(result.valid, false);

  assert.ok(
    result.reasons.includes("running-execution-without-lock")
  );
});

test("heartbeat assessor detects expired heartbeat", () => {
  const assessor =
    new DatabaseRestoreRecoveryWorkerHeartbeatAssessor({
      maximumAgeMs: 1000
    });

  const result = assessor.assess({
    heartbeat: {
      executionId: "execution-1",
      timestamp: 1000
    },
    now: 3000
  });

  assert.equal(result.healthy, false);
  assert.equal(result.stale, true);
});

test("heartbeat assessor accepts fresh heartbeat", () => {
  const assessor =
    new DatabaseRestoreRecoveryWorkerHeartbeatAssessor({
      maximumAgeMs: 1000
    });

  const result = assessor.assess({
    heartbeat: {
      executionId: "execution-1",
      timestamp: 2000
    },
    now: 2500
  });

  assert.equal(result.healthy, true);
});

test("summary builder produces consistent counters", () => {
  const builder =
    new DatabaseRestoreRecoveryNotificationSummaryBuilder();

  const result = builder.build({
    executionId: "execution-1",
    startedAt: 1000,
    finishedAt: 2000,
    results: [
      { id: "1", status: "sent" },
      { id: "2", status: "failed" },
      { id: "3", status: "skipped" },
      {
        id: "4",
        status: "delivery-acknowledgement-uncertain"
      }
    ]
  });

  assert.equal(result.examined, 4);
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.uncertain, 1);
});

test("batch validator accepts valid worker summary", () => {
  const validator =
    new DatabaseRestoreRecoveryNotificationBatchValidator();

  const result = validator.validate({
    examined: 2,
    sent: 1,
    failed: 0,
    skipped: 1,
    uncertain: 0,
    durationMs: 100,
    results: [
      { id: "1", status: "sent" },
      { id: "2", status: "skipped" }
    ]
  });

  assert.equal(result.valid, true);
});

test("batch validator rejects inconsistent counters", () => {
  const validator =
    new DatabaseRestoreRecoveryNotificationBatchValidator();

  const result = validator.validate({
    examined: 1,
    sent: 5,
    failed: 0,
    skipped: 0,
    uncertain: 0,
    durationMs: 100,
    results: [
      { id: "1", status: "sent" }
    ]
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("sent-count-mismatch"));
});

test("recovery gate rejects missing authorization", async () => {
  const gate = new DatabaseRestoreRecoveryExecutionGate({
    authorizationVerifier: {
      async verify(decision) {
        return decision?.authorized === true;
      }
    }
  });

  const result = await gate.assess({
    explicitlyRequested: true,
    authorizationDecision: {
      authorized: false
    },
    integrity: {
      valid: true
    },
    ownership: {
      owned: true
    }
  });

  assert.equal(result.permittedToConsider, false);
  assert.equal(result.automaticRecovery, false);
});

test("recovery gate permits consideration with all evidence", async () => {
  const gate = new DatabaseRestoreRecoveryExecutionGate({
    authorizationVerifier: {
      async verify(decision) {
        return decision?.authorized === true;
      }
    }
  });

  const result = await gate.assess({
    explicitlyRequested: true,
    authorizationDecision: {
      authorized: true
    },
    integrity: {
      valid: true
    },
    ownership: {
      owned: true
    }
  });

  assert.equal(result.permittedToConsider, true);
  assert.equal(result.automaticRecovery, false);
});

test("evidence recorder rejects unsupported evidence events", () => {
  const recorder =
    new DatabaseRestoreRecoveryDeliveryEvidenceRecorder({
      evidenceStore: {
        append() {
          return {};
        }
      }
    });

  assert.throws(
    () => recorder.record({
      notificationId: "notification-1",
      type: "unknown-event"
    }),
    /Unsupported delivery evidence event/
  );
});
