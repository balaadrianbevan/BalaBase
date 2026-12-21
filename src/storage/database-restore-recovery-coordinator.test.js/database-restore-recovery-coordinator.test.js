
/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATOR TESTS
 * Version: 1.0.0
 *
 * Tests restore coordination, policy enforcement,
 * operation journaling and destination locking.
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
  DatabaseRestoreRecoveryPolicy
} from "./database-restore-recovery-policy.js";

import {
  DatabaseRestoreOperationJournal
} from "./database-restore-operation-journal.js";

import {
  DatabaseRestoreOperationLock
} from "./database-restore-operation-lock.js";

import {
  DatabaseRestoreRecoveryCoordinator
} from "./database-restore-recovery-coordinator.js";

const root = mkdtempSync(
  join(tmpdir(), "balabase-restore-coordinator-")
);

let passed = 0;
let failed = 0;

function test(name, callback) {
  return Promise.resolve()
    .then(callback)
    .then(() => {
      passed++;
      process.stdout.write(`PASS: ${name}\n`);
    })
    .catch(error => {
      failed++;
      process.stderr.write(`FAIL: ${name}\n`);
      process.stderr.write(`${error.stack}\n`);
    });
}

function createCoordinator(restoreImplementation) {
  const policy = new DatabaseRestoreRecoveryPolicy({
    allowOverwrite: true
  });

  const journal = new DatabaseRestoreOperationJournal({
    filePath: join(root, "operations.jsonl")
  });

  const lock = new DatabaseRestoreOperationLock();

  const restoreService = {
    restoreDatabase: restoreImplementation
  };

  return {
    coordinator: new DatabaseRestoreRecoveryCoordinator({
      restoreService,
      policy,
      journal,
      lock
    }),
    journal,
    lock
  };
}

const validOptions = {
  backupPath: join(root, "backup.sqlite"),
  destinationPath: join(root, "destination.sqlite"),
  confirmOfflineRestore: true
};

async function runTests() {
  try {
    const successful = createCoordinator(async () => ({
      success: true,
      restoredPath: validOptions.destinationPath,
      sha256: "a".repeat(64)
    }));

    await test("Coordinates a successful restore", async () => {
      const result = await successful.coordinator.restore(
        validOptions
      );

      assert.equal(result.success, true);
      assert.ok(result.operationId);
      assert.equal(successful.lock.size, 0);
    });

    await test("Records successful restore states", () => {
      const records = successful.journal.list();

      assert.equal(records.length, 2);
      assert.equal(records[0].state, "started");
      assert.equal(records[1].state, "succeeded");

      assert.equal(
        records[0].operationId,
        records[1].operationId
      );
    });

    const unsuccessful = createCoordinator(async () => {
      throw new Error("Simulated restore failure.");
    });

    await test("Records failed restore operations", async () => {
      await assert.rejects(
        unsuccessful.coordinator.restore(validOptions),
        /Simulated restore failure/
      );

      const records = unsuccessful.journal.list();

      assert.equal(records.length, 2);
      assert.equal(records[0].state, "started");
      assert.equal(records[1].state, "failed");

      assert.match(
        records[1].error,
        /Simulated restore failure/
      );
    });

    await test("Releases lock after restore failure", () => {
      assert.equal(unsuccessful.lock.size, 0);
    });

    const locked = createCoordinator(async () => ({
      success: true
    }));

    await test("Prevents concurrent destination locking", async () => {
      const lease = locked.lock.acquire(
        validOptions.destinationPath
      );

      await assert.rejects(
        locked.coordinator.restore(validOptions),
        /already holds this destination lock/
      );

      lease.release();
    });

    await test("Rejects missing offline confirmation", async () => {
      await assert.rejects(
        successful.coordinator.restore({
          ...validOptions,
          confirmOfflineRestore: false
        }),
        /offline restore confirmation/
      );
    });

    await test("Rejects overwrite prohibited by policy", async () => {
      const restricted = createCoordinator(async () => ({
        success: true
      }));

      restricted.coordinator.policy =
        new DatabaseRestoreRecoveryPolicy();

      await assert.rejects(
        restricted.coordinator.restore({
          ...validOptions,
          overwrite: true
        }),
        /overwrite is prohibited/
      );
    });

    await test("Does not journal a policy-rejected operation", () => {
      assert.equal(
        successful.journal.list().length,
        2
      );
    });

    await test("Reports incomplete operations from journal", () => {
      const incomplete = successful.coordinator
        .getIncompleteOperations();

      assert.deepEqual(incomplete, []);
    });

    await test("Allows lock release only once", () => {
      const lease = successful.lock.acquire(
        join(root, "independent.sqlite")
      );

      assert.equal(lease.release(), true);
      assert.equal(lease.release(), false);
    });

  } finally {
    rmSync(root, {
      recursive: true,
      force: true
    });
  }

  process.stdout.write("\n");
  process.stdout.write(
    "BALABASE RESTORE RECOVERY COORDINATOR RESULTS\n"
  );
  process.stdout.write(`PASSED: ${passed}\n`);
  process.stdout.write(`FAILED: ${failed}\n`);
  process.stdout.write(`TOTAL: ${passed + failed}\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

await runTests();
