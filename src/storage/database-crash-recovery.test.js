
/*
 * BALABASE DATABASE CRASH RECOVERY TESTS
 * Version: 1.9.0
 *
 * Tests disk-backed persistence, abrupt process
 * termination, transaction rollback and reopening.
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
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  SQLiteStorageAdapter
} from "./sqlite-adapter.js";

import {
  DatabaseRecoveryAssessment
} from "./database-recovery-assessment.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-crash-recovery-")
);

const databasePath = join(
  directory,
  "crash-recovery.sqlite"
);

const fixturePath = fileURLToPath(
  new URL("./database-crash-fixture.js", import.meta.url)
);

const assessmentService =
  new DatabaseRecoveryAssessment();

let adapter;
let collectionId;
let committedRecordId;
let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

try {
  await test(
    "Create a disk-backed SQLite database",
    async () => {
      adapter = new SQLiteStorageAdapter({
        databasePath
      });

      const connection = await adapter.checkConnection();

      assert.equal(connection.connected, true);
      assert.equal(connection.provider, "BalaBase SQLite");
    }
  );

  await test(
    "Create a collection for crash recovery testing",
    async () => {
      const collection = await adapter.createCollection(
        "crash-test-user",
        "crash-test-project",
        {
          name: "crash_recovery_records",
          description: "Crash recovery integration test",
          fields: [
            { name: "name", type: "text" }
          ]
        }
      );

      collectionId = collection.id;

      assert.ok(collectionId);
    }
  );

  await test(
    "Persist a committed record before termination",
    async () => {
      const record = await adapter.createRecord(
        "crash-test-user",
        "crash-test-project",
        collectionId,
        {
          name: "Committed before crash"
        }
      );

      committedRecordId = record.id;

      assert.ok(committedRecordId);
    }
  );

  await test(
    "Close the parent database connection",
    async () => {
      adapter.close();
      adapter = null;

      assert.equal(true, true);
    }
  );

  await test(
    "Terminate a child process during an unfinished transaction",
    async () => {
      const child = spawnSync(
        process.execPath,
        [
          fixturePath,
          databasePath,
          collectionId
        ],
        {
          encoding: "utf8",
          timeout: 15000
        }
      );

      assert.equal(
        child.error,
        undefined,
        child.error?.message
      );

      assert.equal(
        child.status,
        23,
        `Unexpected child exit: ${child.stderr}`
      );
    }
  );

  await test(
    "Reopen the database after child process termination",
    async () => {
      adapter = new SQLiteStorageAdapter({
        databasePath
      });

      const connection = await adapter.checkConnection();

      assert.equal(connection.connected, true);
    }
  );

  await test(
    "Preserve the previously committed record",
    async () => {
      const record = await adapter.getRecord(
        "crash-test-user",
        "crash-test-project",
        collectionId,
        committedRecordId
      );

      assert.ok(record);
      assert.equal(
        record.name,
        "Committed before crash"
      );
    }
  );

  await test(
    "Do not expose the unfinished transaction record",
    async () => {
      const records = await adapter.listRecords(
        "crash-test-user",
        "crash-test-project",
        collectionId
      );

      assert.equal(records.length, 1);
      assert.equal(
        records[0].name,
        "Committed before crash"
      );
    }
  );

  await test(
    "Assess database integrity after reopening",
    async () => {
      const assessment =
        await assessmentService.assessDatabase(databasePath);

      assert.equal(assessment.success, true);
      assert.equal(assessment.healthy, true);
      assert.equal(assessment.recoveryRequired, false);
      assert.equal(
        assessment.quickCheck.passed,
        true
      );
      assert.equal(
        assessment.integrityCheck.passed,
        true
      );
      assert.equal(
        assessment.foreignKeyCheck.passed,
        true
      );
      assert.equal(
        assessment.schemaCheck.passed,
        true
      );
      assert.equal(
        assessment.automaticRepairPerformed,
        false
      );
      assert.equal(assessment.dataModified, false);
    }
  );

} finally {
  if (adapter) {
    adapter.close();
  }

  rmSync(directory, {
    recursive: true,
    force: true
  });

  console.log("\n--------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("--------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  }
}
