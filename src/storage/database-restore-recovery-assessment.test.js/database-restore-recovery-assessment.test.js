/*
 * BALABASE DATABASE RESTORE RECOVERY ASSESSMENT TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  DatabaseRestoreOperationJournal
} from "./database-restore-operation-journal.js";

import {
  DatabaseRestoreOperationLock
} from "./database-restore-operation-lock.js";

import {
  DatabaseRestoreRecoveryAssessment
} from "./database-restore-recovery-assessment.js";

const root = mkdtempSync(
  join(tmpdir(), "balabase-recovery-assessment-")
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

function createAssessment(name = "default") {
  const journal = new DatabaseRestoreOperationJournal({
    filePath: join(root, `${name}.jsonl`)
  });

  const lock = new DatabaseRestoreOperationLock();

  const assessment = new DatabaseRestoreRecoveryAssessment({
    journal,
    lock
  });

  return {
    journal,
    lock,
    assessment
  };
}

async function run() {
  try {
    const destination = join(root, "database.sqlite");

    const clean = createAssessment("clean");

    await test("Reports a clear destination", () => {
      const report = clean.assessment.assess(destination);

      assert.equal(report.status, "clear");
      assert.equal(report.incompleteCount, 0);
      assert.equal(report.lock.locked, false);
    });

    const unresolved = createAssessment("unresolved");

    unresolved.journal.append("started", {
      destinationPath: destination,
      backupPath: join(root, "backup.sqlite")
    });

    await test("Detects an interrupted restore operation", () => {
      const report = unresolved.assessment.assess(destination);

      assert.equal(
        report.status,
        "unresolved-restore"
      );

      assert.equal(report.incompleteCount, 1);
      assert.equal(report.recordCount, 1);
    });

    await test("Does not modify the journal during assessment", () => {
      const before = unresolved.journal.list();

      unresolved.assessment.assess(destination);

      const after = unresolved.journal.list();

      assert.deepEqual(after, before);
    });

    const locked = createAssessment("locked");

    await test("Reports an active destination lock", () => {
      const lease = locked.lock.acquire(destination);

      const report = locked.assessment.assess(destination);

      assert.equal(
        report.status,
        "destination-locked"
      );

      assert.equal(report.lock.locked, true);
      assert.equal(report.lock.ownerAlive, true);

      lease.release();
    });

    const malformed = createAssessment("malformed");

    await test("Reports malformed lock metadata for manual review", () => {
      const lockPath =
        `${resolve(destination)}.balabase-restore.lock`;

      writeFileSync(lockPath, "{invalid-json");

      try {
        const report =
          malformed.assessment.assess(destination);

        assert.equal(
          report.status,
          "manual-review-required"
        );

        assert.equal(report.lock, null);
      } finally {
        rmSync(lockPath, { force: true });
      }
    });

  } finally {
    rmSync(root, {
      recursive: true,
      force: true
    });
  }

  process.stdout.write("\n");
  process.stdout.write(
    "BALABASE RESTORE RECOVERY ASSESSMENT RESULTS\n"
  );
  process.stdout.write(`PASSED: ${passed}\n`);
  process.stdout.write(`FAILED: ${failed}\n`);
  process.stdout.write(`TOTAL: ${passed + failed}\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

await run();
