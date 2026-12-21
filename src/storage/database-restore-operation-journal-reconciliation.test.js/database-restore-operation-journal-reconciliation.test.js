/*
 * BALABASE DATABASE RESTORE JOURNAL RECONCILIATION TESTS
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

const root = mkdtempSync(
  join(tmpdir(), "balabase-journal-reconciliation-")
);

const filePath = join(root, "operations.jsonl");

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

async function run() {
  try {
    const journal = new DatabaseRestoreOperationJournal({
      filePath
    });

    const started = journal.append("started", {
      destinationPath: join(root, "database.sqlite"),
      backupPath: join(root, "backup.sqlite")
    });

    await test("Records an explicit reconciliation outcome", () => {
      const record = journal.append("reconciled", {
        operationId: started.operationId,
        reconciliationStatus: "restore-not-applied",
        evidenceReference: "assessment-record-001"
      });

      assert.equal(record.state, "reconciled");
      assert.equal(
        record.reconciliationStatus,
        "restore-not-applied"
      );
      assert.equal(
        record.evidenceReference,
        "assessment-record-001"
      );
    });

    await test("Removes reconciled operations from incomplete operations", () => {
      assert.equal(
        journal.getIncompleteOperations().length,
        0
      );
    });

    await test("Rejects reconciliation without evidence", () => {
      const pending = journal.append("started", {
        destinationPath: join(root, "second.sqlite")
      });

      assert.throws(
        () => journal.append("reconciled", {
          operationId: pending.operationId,
          reconciliationStatus: "restore-completed"
        }),
        /evidence reference are required/
      );
    });

    await test("Rejects an invalid reconciliation outcome", () => {
      const pending = journal.getIncompleteOperations()[0];

      assert.throws(
        () => journal.append("reconciled", {
          operationId: pending.operationId,
          reconciliationStatus: "unknown",
          evidenceReference: "assessment-record-002"
        }),
        /Invalid reconciliation status/
      );
    });

    await test("Reloads reconciliation records from disk", () => {
      const reopened = new DatabaseRestoreOperationJournal({
        filePath
      });

      const records = reopened.getOperation(
        started.operationId
      );

      assert.equal(records.length, 2);
      assert.equal(records[1].state, "reconciled");
      assert.equal(
        records[1].evidenceReference,
        "assessment-record-001"
      );
    });

    await test("Rejects a second terminal state after reconciliation", () => {
      assert.throws(
        () => journal.append("failed", {
          operationId: started.operationId,
          error: "Late failure"
        }),
        /started and unfinished/
      );
    });

  } finally {
    rmSync(root, {
      recursive: true,
      force: true
    });
  }

  process.stdout.write("\n");
  process.stdout.write(`PASSED: ${passed}\n`);
  process.stdout.write(`FAILED: ${failed}\n`);
  process.stdout.write(`TOTAL: ${passed + failed}\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

await run();
