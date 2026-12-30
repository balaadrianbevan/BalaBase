/*
 * BALABASE DATABASE RESTORE RECONCILIATION SERVICE TESTS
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
  DatabaseRestoreOperationJournal
} from "./database-restore-operation-journal.js";

import {
  DatabaseRestoreOperationLock
} from "./database-restore-operation-lock.js";

import {
  DatabaseRestoreReconciliationService
} from "./database-restore-reconciliation-service.js";

const root = mkdtempSync(
  join(tmpdir(), "balabase-reconciliation-service-")
);

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    process.stdout.write(`PASS: ${name}\n`);
  } catch (error) {
    failed++;
    process.stderr.write(`FAIL: ${name}\n`);
    process.stderr.write(`${error.stack}\n`);
  }
}

function createSetup(name) {
  const destination = join(root, `${name}.sqlite`);

  const journal = new DatabaseRestoreOperationJournal({
    filePath: join(root, `${name}.jsonl`)
  });

  const lock = new DatabaseRestoreOperationLock();

  const service = new DatabaseRestoreReconciliationService({
    journal,
    lock
  });

  const started = journal.append("started", {
    destinationPath: destination,
    backupPath: join(root, `${name}-backup.sqlite`)
  });

  return {
    destination,
    journal,
    lock,
    service,
    operationId: started.operationId
  };
}

async function run() {
  try {
    const successful = createSetup("successful");

    await test("Requires explicit manual confirmation", () => {
      assert.throws(
        () => successful.service.reconcile({
          operationId: successful.operationId,
          destinationPath: successful.destination,
          reconciliationStatus: "restore-not-applied",
          evidenceReference: "evidence-001"
        }),
        /confirmation is required/
      );
    });

    await test("Rejects missing evidence reference", () => {
      assert.throws(
        () => successful.service.reconcile({
          operationId: successful.operationId,
          destinationPath: successful.destination,
          reconciliationStatus: "restore-not-applied",
          confirmManualReview: true
        }),
        /evidence reference is required/
      );
    });

    await test("Rejects an invalid reconciliation outcome", () => {
      assert.throws(
        () => successful.service.reconcile({
          operationId: successful.operationId,
          destinationPath: successful.destination,
          reconciliationStatus: "unknown",
          evidenceReference: "evidence-001",
          confirmManualReview: true
        }),
        /Invalid reconciliation outcome/
      );
    });

    await test("Reconciles a confirmed unresolved operation", () => {
      const result = successful.service.reconcile({
        operationId: successful.operationId,
        destinationPath: successful.destination,
        reconciliationStatus: "restore-not-applied",
        evidenceReference: "verified-assessment-001",
        confirmManualReview: true
      });

      assert.equal(result.success, true);
      assert.equal(
        result.reconciliationStatus,
        "restore-not-applied"
      );

      assert.equal(
        successful.journal.getIncompleteOperations().length,
        0
      );

      assert.equal(successful.lock.size, 0);
    });

    const active = createSetup("active-lock");

    await test("Rejects reconciliation while another process holds the lock", () => {
      const lease = active.lock.acquire(active.destination);

      try {
        assert.throws(
          () => active.service.reconcile({
            operationId: active.operationId,
            destinationPath: active.destination,
            reconciliationStatus: "restore-not-applied",
            evidenceReference: "verified-assessment-002",
            confirmManualReview: true
          }),
          /active process holds/
        );
      } finally {
        lease.release();
      }
    });

    const mismatched = createSetup("mismatched");

    await test("Rejects an operation belonging to another destination", () => {
      assert.throws(
        () => mismatched.service.reconcile({
          operationId: mismatched.operationId,
          destinationPath: join(root, "different.sqlite"),
          reconciliationStatus: "restore-not-applied",
          evidenceReference: "verified-assessment-003",
          confirmManualReview: true
        }),
        /does not match/
      );
    });

    await test("Rejects a second reconciliation of the same operation", () => {
      assert.throws(
        () => successful.service.reconcile({
          operationId: successful.operationId,
          destinationPath: successful.destination,
          reconciliationStatus: "restore-completed",
          evidenceReference: "verified-assessment-004",
          confirmManualReview: true
        }),
        /terminal journal record/
      );
    });

    const completed = createSetup("completed");

    completed.journal.append("succeeded", {
      operationId: completed.operationId
    });

    await test("Does not reconcile an already completed operation", () => {
      assert.throws(
        () => completed.service.reconcile({
          operationId: completed.operationId,
          destinationPath: completed.destination,
          reconciliationStatus: "restore-completed",
          evidenceReference: "verified-assessment-005",
          confirmManualReview: true
        }),
        /terminal journal record/
      );
    });

  } finally {
    rmSync(root, {
      recursive: true,
      force: true
    });
  }

  process.stdout.write("\n");
  process.stdout.write(
    "BALABASE RESTORE RECONCILIATION SERVICE RESULTS\n"
  );
  process.stdout.write(`PASSED: ${passed}\n`);
  process.stdout.write(`FAILED: ${failed}\n`);
  process.stdout.write(`TOTAL: ${passed + failed}\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

await run();
