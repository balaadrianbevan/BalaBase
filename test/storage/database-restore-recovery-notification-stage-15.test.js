/*
 * BALABASE NOTIFICATION STAGE 15 TESTS
 * Version: 1.0.0
 *
 * Tests ownership, delivery integrity,
 * acknowledgement and recovery governance.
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
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryNotificationOwnershipGuard
} from "../../src/storage/database-restore-recovery-notification-ownership-guard.js";

import {
  DatabaseRestoreRecoveryOutboxOwnershipVerifier
} from "../../src/storage/database-restore-recovery-outbox-ownership-verifier.js";

import {
  DatabaseRestoreRecoveryDeliveryConflictDetector
} from "../../src/storage/database-restore-recovery-delivery-conflict-detector.js";

import {
  DatabaseRestoreRecoveryNotificationEvidenceStore
} from "../../src/storage/database-restore-recovery-notification-evidence-store.js";

import {
  DatabaseRestoreRecoveryAcknowledgementReconciler
} from "../../src/storage/database-restore-recovery-acknowledgement-reconciler.js";

import {
  DatabaseRestoreRecoveryAuthorizationAudit
} from "../../src/storage/database-restore-recovery-authorization-audit.js";

import {
  DatabaseRestoreRecoveryWorkerConsistencyChecker
} from "../../src/storage/database-restore-recovery-worker-consistency-checker.js";

import {
  DatabaseRestoreRecoveryNotificationStateIntegrity
} from "../../src/storage/database-restore-recovery-notification-state-integrity.js";

import {
  DatabaseRestoreRecoveryOperationalIncidentAssessor
} from "../../src/storage/database-restore-recovery-operational-incident-assessor.js";

function createLock() {
  let acquired = false;

  return {
    acquire() {
      if (acquired) {
        return { acquired: false };
      }

      acquired = true;
      return { acquired: true };
    },

    inspect() {
      return { exists: acquired };
    },

    release() {
      if (!acquired) {
        return { released: false };
      }

      acquired = false;
      return { released: true };
    }
  };
}

test("ownership guard acquires and releases ownership", () => {
  const guard =
    new DatabaseRestoreRecoveryNotificationOwnershipGuard({
      lockFactory: createLock
    });

  assert.equal(guard.acquire().acquired, true);
  assert.equal(guard.assertOwned(), true);
  assert.equal(guard.release().released, true);
});

test("ownership verifier rejects unowned mutations", () => {
  const verifier =
    new DatabaseRestoreRecoveryOutboxOwnershipVerifier({
      ownershipGuard: {
        assertOwned() {
          throw new Error("Not owner");
        }
      }
    });

  assert.equal(verifier.verify().authorized, false);

  assert.throws(
    () => verifier.execute(() => "changed"),
    /ownership not verified/
  );
});

test("ownership verifier permits synchronous owned mutations", () => {
  const verifier =
    new DatabaseRestoreRecoveryOutboxOwnershipVerifier({
      ownershipGuard: {
        assertOwned() {
          return true;
        }
      }
    });

  assert.equal(
    verifier.execute(() => "success"),
    "success"
  );

  assert.throws(
    () => verifier.execute(async () => "success"),
    /must be synchronous/
  );
});

test("delivery conflict detector identifies duplicate active executions", () => {
  const detector =
    new DatabaseRestoreRecoveryDeliveryConflictDetector();

  const result = detector.inspect({
    notification: {
      id: "notification-1",
      status: "processing"
    },
    activeExecutions: [
      {
        notificationId: "notification-1",
        status: "running"
      },
      {
        notificationId: "notification-1",
        status: "running"
      }
    ]
  });

  assert.equal(result.conflict, true);
  assert.ok(
    result.reasons.includes("multiple-active-executions")
  );
});

test("evidence store appends and reads evidence", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-stage15-")
  );

  try {
    const store =
      new DatabaseRestoreRecoveryNotificationEvidenceStore({
        filePath: join(directory, "evidence.jsonl"),
        lockFactory: createLock
      });

    const record = store.append({
      notificationId: "notification-1",
      type: "provider-acknowledged",
      executionId: "execution-1",
      details: {
        providerReference: "provider-1"
      }
    });

    assert.equal(
      record.notificationId,
      "notification-1"
    );

    assert.equal(store.list().length, 1);
    assert.equal(
      store.list("notification-1").length,
      1
    );
  } finally {
    rmSync(directory, {
      recursive: true,
      force: true
    });
  }
});

test("acknowledgement reconciler identifies review requirement", () => {
  const reconciler =
    new DatabaseRestoreRecoveryAcknowledgementReconciler();

  const result = reconciler.reconcile({
    notification: {
      id: "notification-1",
      status: "processing"
    },
    evidence: [
      {
        notificationId: "notification-1",
        type: "provider-acknowledged"
      }
    ]
  });

  assert.equal(
    result.assessment,
    "acknowledgement-requires-review"
  );

  assert.equal(result.automaticActionTaken, false);
});

test("authorization audit records an explicit decision", () => {
  let captured;

  const audit =
    new DatabaseRestoreRecoveryAuthorizationAudit({
      auditStore: {
        append(record) {
          captured = record;
          return record;
        }
      }
    });

  audit.record({
    authorized: true,
    operatorReference: "operator-1",
    operationId: "operation-1"
  });

  assert.equal(
    captured.eventType,
    "recovery-authorization-decision"
  );

  assert.equal(captured.outcome, "authorized");
});

test("worker consistency checker detects mismatched execution", () => {
  const checker =
    new DatabaseRestoreRecoveryWorkerConsistencyChecker();

  const result = checker.assess({
    execution: {
      executionId: "execution-1",
      notificationId: "notification-1",
      status: "running"
    },
    heartbeat: {
      executionId: "execution-2"
    },
    notification: {
      id: "notification-1",
      status: "processing"
    }
  });

  assert.equal(result.consistent, false);

  assert.ok(
    result.reasons.includes(
      "execution-heartbeat-mismatch"
    )
  );
});

test("notification integrity verifier detects duplicate IDs", () => {
  const verifier =
    new DatabaseRestoreRecoveryNotificationStateIntegrity();

  const result = verifier.verify({
    state: {
      notifications: [
        {
          id: "duplicate",
          dedupeKey: "key-1",
          status: "pending",
          attempts: 0,
          createdAt: 100,
          updatedAt: 100
        },
        {
          id: "duplicate",
          dedupeKey: "key-2",
          status: "pending",
          attempts: 0,
          createdAt: 100,
          updatedAt: 100
        }
      ]
    }
  });

  assert.equal(result.valid, false);
  assert.ok(
    result.reasons.includes("duplicate-notification-id")
  );
});

test("operational assessor requires review and never authorizes automatic recovery", () => {
  const assessor =
    new DatabaseRestoreRecoveryOperationalIncidentAssessor();

  const result = assessor.assess({
    integrity: { valid: false },
    consistency: { consistent: false },
    conflict: { conflict: true },
    acknowledgement: {
      assessment: "acknowledgement-requires-review"
    },
    lock: { exists: true }
  });

  assert.equal(result.incidentDetected, true);
  assert.equal(result.severity, "high");
  assert.equal(result.recoveryPermitted, false);
  assert.equal(result.automaticRedeliveryPermitted, false);
});
