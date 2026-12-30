
/*
 * BALABASE DATABASE RESTORE RECOVERY TESTS
 * Version: 1.0.0
 *
 * Tests safe restoration recovery, temporary-file
 * cleanup, destination protection and repeated
 * restoration behaviour using real SQLite backups.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  existsSync,
  readdirSync,
  lstatSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { DatabaseSync } from "node:sqlite";

import {
  DatabaseBackupService
} from "./database-backup-service.js";

import {
  DatabaseRestoreService
} from "./database-restore-service.js";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";


const directory = mkdtempSync(
  join(tmpdir(), "balabase-restore-recovery-")
);

const sourcePath = join(directory, "source.sqlite");
const backupPath = join(directory, "backup.sqlite");
const restoredPath = join(directory, "restored.sqlite");
const protectedPath = join(directory, "protected.sqlite");
const missingBackupPath = join(directory, "missing.sqlite");

const backupService = new DatabaseBackupService();
const restoreService = new DatabaseRestoreService();

let passed = 0;
let failed = 0;
let backupResult;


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


function temporaryRestoreFiles() {
  return readdirSync(directory).filter(
    name => name.endsWith(".restore.tmp")
  );
}


try {
  const database = new DatabaseSync(sourcePath);

  try {
    database.exec(`
      CREATE TABLE recovery_records (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL
      );
    `);

    database.prepare(
      "INSERT INTO recovery_records (name) VALUES (?)"
    ).run("BalaBase recovery test");

  } finally {
    database.close();
  }


  await test(
    "Create a valid SQLite backup",
    async () => {
      backupResult = await backupService.createBackup({
        adapter: {
          database: new DatabaseSync(sourcePath)
        },
        sourcePath,
        destinationPath: backupPath,
        requiredTables: ["recovery_records"]
      });

      assert.equal(backupResult.success, true);
      assert.equal(backupResult.sha256.length, 64);
    }
  );


  await test(
    "Reject restoration when offline confirmation is missing",
    async () => {
      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath,
          destinationPath: restoredPath
        }),
        /Offline restoration confirmation/
      );

      assert.equal(existsSync(restoredPath), false);
    }
  );


  await test(
    "Reject restoration when backup is missing",
    async () => {
      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath: missingBackupPath,
          destinationPath: restoredPath,
          confirmOfflineRestore: true,
          requiredTables: ["recovery_records"]
        }),
        /Backup file does not exist/
      );
    }
  );


  await test(
    "Reject invalid expected SHA-256 fingerprints",
    async () => {
      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath,
          destinationPath: restoredPath,
          expectedSHA256: "invalid",
          confirmOfflineRestore: true,
          requiredTables: ["recovery_records"]
        }),
        /Expected SHA-256 fingerprint is invalid/
      );
    }
  );


  await test(
    "Reject a destination that is a directory",
    async () => {
      const destinationDirectory = join(
        directory,
        "destination-directory"
      );

      const { mkdirSync } = await import("node:fs");

      mkdirSync(destinationDirectory);

      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath,
          destinationPath: destinationDirectory,
          confirmOfflineRestore: true,
          requiredTables: ["recovery_records"]
        }),
        /regular file/
      );
    }
  );


  await test(
    "Restore a verified backup successfully",
    async () => {
      const result = await restoreService.restoreDatabase({
        backupPath,
        destinationPath: restoredPath,
        expectedSHA256: backupResult.sha256,
        confirmOfflineRestore: true,
          requiredTables: ["recovery_records"]
      });

      assert.equal(result.success, true);
      assert.equal(result.sha256, backupResult.sha256);
      assert.equal(result.integrityCheck, true);
      assert.equal(result.restoredPath, restoredPath);
      assert.equal(typeof result.directorySynced, "boolean");
    }
  );


  await test(
    "Verify restored database records",
    async () => {
      const database = new DatabaseSync(restoredPath);

      try {
        const record = database.prepare(
          "SELECT name FROM recovery_records WHERE id = 1"
        ).get();

        assert.equal(
          record.name,
          "BalaBase recovery test"
        );

      } finally {
        database.close();
      }
    }
  );


  await test(
    "Verify no temporary restore files remain after success",
    async () => {
      assert.deepEqual(
        temporaryRestoreFiles(),
        []
      );
    }
  );


  await test(
    "Reject accidental replacement of an existing destination",
    async () => {
      writeFileSync(
        protectedPath,
        "protected database contents"
      );

      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath,
          destinationPath: protectedPath,
          confirmOfflineRestore: true,
          requiredTables: ["recovery_records"]
        }),
        /already exists/
      );

      assert.equal(
        existsSync(protectedPath),
        true
      );
    }
  );


  await test(
    "Preserve existing destination contents after rejection",
    async () => {
      const { readFileSync } = await import("node:fs");

      assert.equal(
        readFileSync(protectedPath, "utf8"),
        "protected database contents"
      );
    }
  );


  await test(
    "Allow explicitly authorized destination replacement",
    async () => {
      const result = await restoreService.restoreDatabase({
        backupPath,
        destinationPath: protectedPath,
        expectedSHA256: backupResult.sha256,
        confirmOfflineRestore: true,
          requiredTables: ["recovery_records"],
        overwrite: true
      });

      assert.equal(result.success, true);

      const verification = await verifySQLiteBackup(
        protectedPath,
        { requiredTables: ["recovery_records"] }
      );

      assert.equal(verification.valid, true);
      assert.equal(
        verification.sha256,
        backupResult.sha256
      );
    }
  );


  await test(
    "Verify restored file is a regular non-symbolic file",
    async () => {
      const details = lstatSync(restoredPath);

      assert.equal(details.isFile(), true);
      assert.equal(details.isSymbolicLink(), false);
    }
  );


  await test(
    "Verify repeated restoration to a new destination",
    async () => {
      const secondDestination = join(
        directory,
        "restored-second.sqlite"
      );

      const result = await restoreService.restoreDatabase({
        backupPath,
        destinationPath: secondDestination,
        expectedSHA256: backupResult.sha256,
        confirmOfflineRestore: true,
          requiredTables: ["recovery_records"]
      });

      assert.equal(result.success, true);

      const verification = await verifySQLiteBackup(
        secondDestination,
        { requiredTables: ["recovery_records"] }
      );

      assert.equal(verification.valid, true);
    }
  );


  await test(
    "Reject corrupted backup without publishing a destination",
    async () => {
      const corruptPath = join(
        directory,
        "corrupt.sqlite"
      );

      const badDestination = join(
        directory,
        "bad-restoration.sqlite"
      );

      writeFileSync(
        corruptPath,
        "not a valid SQLite database"
      );

      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath: corruptPath,
          destinationPath: badDestination,
          confirmOfflineRestore: true,
          requiredTables: ["recovery_records"]
        })
      );

      assert.equal(
        existsSync(badDestination),
        false
      );
    }
  );


  await test(
    "Verify temporary files are absent after failed restoration",
    async () => {
      assert.deepEqual(
        temporaryRestoreFiles(),
        []
      );
    }
  );


} finally {
  console.log("\n--------------------------------");
  console.log("BALABASE RESTORE RECOVERY TESTS");
  console.log("--------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("--------------------------------");

  rmSync(directory, {
    recursive: true,
    force: true
  });

  if (failed > 0) {
    process.exitCode = 1;
  }
}