
/*
 * BALABASE VERIFIED RESTORE RECONCILIATION TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreVerifiedReconciliationService
} from "./database-restore-verified-reconciliation-service.js";

function createFixture() {
  const calls = [];

  const verifier = {
    verify(options) {
      calls.push({
        type: "verify",
        options
      });

      return {
        verified: true,
        evidenceReference: "sha256:" + "a".repeat(64)
      };
    }
  };

  const reconciliationService = {
    reconcile(options) {
      calls.push({
        type: "reconcile",
        options
      });

      return {
        reconciled: true,
        operationId: options.operationId
      };
    }
  };

  return {
    calls,
    service: new DatabaseRestoreVerifiedReconciliationService({
      verifier,
      reconciliationService
    })
  };
}

function runTest(name, callback) {
  try {
    callback();
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${name}\n`);
    throw error;
  }
}

runTest("requires a verifier", () => {
  assert.throws(
    () => new DatabaseRestoreVerifiedReconciliationService({
      reconciliationService: {
        reconcile() {}
      }
    }),
    /verifier/
  );
});

runTest("requires a reconciliation service", () => {
  assert.throws(
    () => new DatabaseRestoreVerifiedReconciliationService({
      verifier: {
        verify() {}
      }
    }),
    /reconciliation service/
  );
});

runTest("requires explicit manual review", () => {
  const { service } = createFixture();

  assert.throws(
    () => service.reconcileVerifiedRestore({
      operationId: "operation-1",
      destinationPath: "/tmp/database.sqlite",
      confirmManualReview: false
    }),
    /manual review/
  );
});

runTest("verifies before recording reconciliation", () => {
  const { service, calls } = createFixture();

  const result = service.reconcileVerifiedRestore({
    operationId: "operation-2",
    destinationPath: "/tmp/database.sqlite",
    confirmManualReview: true
  });

  assert.equal(result.verified, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].type, "verify");
  assert.equal(calls[1].type, "reconcile");
});

runTest("passes verification evidence into reconciliation", () => {
  const { service, calls } = createFixture();

  service.reconcileVerifiedRestore({
    operationId: "operation-3",
    destinationPath: "/tmp/database.sqlite",
    confirmManualReview: true
  });

  assert.equal(
    calls[1].options.evidenceReference,
    "sha256:" + "a".repeat(64)
  );

  assert.equal(
    calls[1].options.reconciliationStatus,
    "restore-completed"
  );
});

runTest("does not reconcile after failed verification", () => {
  let reconciliationCalls = 0;

  const service =
    new DatabaseRestoreVerifiedReconciliationService({
      verifier: {
        verify() {
          throw new Error("Verification failed");
        }
      },
      reconciliationService: {
        reconcile() {
          reconciliationCalls += 1;
        }
      }
    });

  assert.throws(
    () => service.reconcileVerifiedRestore({
      operationId: "operation-4",
      destinationPath: "/tmp/database.sqlite",
      confirmManualReview: true
    }),
    /Verification failed/
  );

  assert.equal(reconciliationCalls, 0);
});

runTest("rejects verification without evidence", () => {
  const service =
    new DatabaseRestoreVerifiedReconciliationService({
      verifier: {
        verify() {
          return {
            verified: true,
            evidenceReference: ""
          };
        }
      },
      reconciliationService: {
        reconcile() {
          throw new Error("Must not reconcile");
        }
      }
    });

  assert.throws(
    () => service.reconcileVerifiedRestore({
      operationId: "operation-5",
      destinationPath: "/tmp/database.sqlite",
      confirmManualReview: true
    }),
    /evidence/
  );
});

runTest("requires an operation identifier", () => {
  const { service } = createFixture();

  assert.throws(
    () => service.reconcileVerifiedRestore({
      destinationPath: "/tmp/database.sqlite",
      confirmManualReview: true
    }),
    /operationId/
  );
});

process.stdout.write(
  "\nVerified reconciliation tests passed: 8\n"
);
