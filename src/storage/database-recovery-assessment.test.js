
/*
 * BALABASE DATABASE RECOVERY ASSESSMENT TESTS
 * Version: 1.9.0
 *
 * Tests read-only database assessment,
 * missing files and invalid database files.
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
import { join } from "node:path";

import {
  SQLiteStorageAdapter
} from "./sqlite-adapter.js";

import {
  DatabaseRecoveryAssessment
} from "./database-recovery-assessment.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-assessment-")
);

const databasePath = join(
  directory,
  "assessment.sqlite"
);

const missingPath = join(
  directory,
  "missing.sqlite"
);

const invalidPath = join(
  directory,
  "invalid.sqlite"
);

const service = new DatabaseRecoveryAssessment();

let adapter;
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
  adapter = new SQLiteStorageAdapter({
    databasePath
  });

  await test(
    "Assess a valid BalaBase SQLite database",
    async () => {
      const result = await service.assessDatabase(
        databasePath
      );

      assert.equal(result.success, true);
      assert.equal(result.healthy, true);
      assert.equal(result.recoveryRequired, false);
    }
  );

  await test(
    "Verify required database tables",
    async () => {
      const result = await service.assessDatabase(
        databasePath
      );

      assert.equal(
        result.schemaCheck.passed,
        true
      );

      assert.ok(
        result.schemaCheck.availableTables.includes(
          "database_collections"
        )
      );

      assert.ok(
        result.schemaCheck.availableTables.includes(
          "database_records"
        )
      );
    }
  );

  await test(
    "Confirm assessment never modifies database data",
    async () => {
      const result = await service.assessDatabase(
        databasePath
      );

      assert.equal(
        result.automaticRepairPerformed,
        false
      );

      assert.equal(result.dataModified, false);
    }
  );

  await test(
    "Reject a missing database file",
    async () => {
      await assert.rejects(
        () => service.assessDatabase(missingPath),
        /does not exist/
      );
    }
  );

  await test(
    "Reject an invalid SQLite database file",
    async () => {
      writeFileSync(
        invalidPath,
        "This is not a valid SQLite database."
      );

      await assert.rejects(
        () => service.assessDatabase(invalidPath)
      );
    }
  );

  await test(
    "Return a journal mode for the valid database",
    async () => {
      const result = await service.assessDatabase(
        databasePath
      );

      assert.ok(
        ["delete", "wal", "truncate", "persist", "memory", "off"]
          .includes(result.journalMode)
      );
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
