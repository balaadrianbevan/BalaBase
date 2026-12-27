
/*
 * BALABASE DATABASE BACKUP AND RESTORE TESTS
 * Version: 1.8.0
 *
 * Tests real disk-backed SQLite databases,
 * integrity verification and safe restoration.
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

import { SQLiteStorageAdapter } from "./sqlite-adapter.js";
import { DatabaseBackupService } from "./database-backup-service.js";
import { DatabaseRestoreService } from "./database-restore-service.js";
import { verifySQLiteBackup } from "./database-backup-integrity.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-backup-test-")
);

const sourcePath = join(directory, "source.sqlite");
const backupPath = join(directory, "backup.sqlite");
const restoredPath = join(directory, "restored.sqlite");
const protectedPath = join(directory, "protected.sqlite");
const corruptPath = join(directory, "corrupt.sqlite");

const backupService = new DatabaseBackupService();
const restoreService = new DatabaseRestoreService();

let adapter;
let collectionId;
let recordId;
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

try {
  adapter = new SQLiteStorageAdapter({
    databasePath: sourcePath
  });

  await test(
    "Create a disk-backed SQLite database",
    async () => {
      const result = await adapter.checkConnection();

      assert.equal(result.connected, true);
      assert.equal(result.provider, "BalaBase SQLite");
    }
  );

  await test(
    "Create a collection and record",
    async () => {
      const collection = await adapter.createCollection(
        "backup-user",
        "backup-project",
        {
          name: "backup_customers",
          description: "Backup integration records",
          fields: [
            { name: "name", type: "text" },
            { name: "email", type: "text" }
          ]
        }
      );

      collectionId = collection.id;

      const record = await adapter.createRecord(
        "backup-user",
        "backup-project",
        collectionId,
        {
          name: "Backup Test",
          email: "backup@example.com"
        }
      );

      recordId = record.id;

      assert.ok(collectionId);
      assert.ok(recordId);
    }
  );

  await test(
    "Create a consistent SQLite backup",
    async () => {
      backupResult = await backupService.createBackup({
        adapter,
        sourcePath,
        destinationPath: backupPath
      });

      assert.equal(backupResult.success, true);
      assert.ok(backupResult.pagesTransferred > 0);
      assert.equal(backupResult.sha256.length, 64);
    }
  );

  await test(
    "Verify backup integrity and required tables",
    async () => {
      const result = await verifySQLiteBackup(backupPath);

      assert.equal(result.valid, true);
      assert.equal(result.integrityCheck, true);
      assert.equal(result.foreignKeyErrors, 0);
      assert.equal(result.requiredTablesPresent, true);
      assert.equal(result.sha256, backupResult.sha256);
    }
  );

  await test(
    "Reject a second backup to an existing destination",
    async () => {
      await assert.rejects(
        () => backupService.createBackup({
          adapter,
          sourcePath,
          destinationPath: backupPath
        }),
        /already exists/
      );
    }
  );

  await test(
    "Close the original database before restoration",
    async () => {
      adapter.close();
      adapter = null;

      assert.equal(true, true);
    }
  );

  await test(
    "Reject restoration without offline confirmation",
    async () => {
      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath,
          destinationPath: restoredPath
        }),
        /Offline restoration confirmation/
      );
    }
  );

  await test(
    "Reject restoration with an incorrect SHA-256",
    async () => {
      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath,
          destinationPath: restoredPath,
          expectedSHA256: "0".repeat(64),
          confirmOfflineRestore: true
        }),
        /SHA-256 fingerprint/
      );
    }
  );

  await test(
    "Restore a verified backup to a new database",
    async () => {
      const result = await restoreService.restoreDatabase({
        backupPath,
        destinationPath: restoredPath,
        expectedSHA256: backupResult.sha256,
        confirmOfflineRestore: true
      });

      assert.equal(result.success, true);
      assert.equal(result.sha256, backupResult.sha256);
    }
  );

  await test(
    "Verify restored records after reopening the database",
    async () => {
      const restoredAdapter = new SQLiteStorageAdapter({
        databasePath: restoredPath
      });

      try {
        const collection = await restoredAdapter.getCollection(
          "backup-user",
          "backup-project",
          collectionId
        );

        const record = await restoredAdapter.getRecord(
          "backup-user",
          "backup-project",
          collectionId,
          recordId
        );

        assert.ok(collection);
        assert.equal(collection.name, "backup_customers");
        assert.ok(record);
        assert.equal(record.name, "Backup Test");
        assert.equal(record.email, "backup@example.com");
      } finally {
        restoredAdapter.close();
      }
    }
  );

  await test(
    "Protect an existing destination from accidental overwrite",
    async () => {
      writeFileSync(protectedPath, "protected-existing-file");

      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath,
          destinationPath: protectedPath,
          confirmOfflineRestore: true
        }),
        /already exists/
      );
    }
  );

  await test(
    "Allow explicitly confirmed replacement of an existing file",
    async () => {
      const result = await restoreService.restoreDatabase({
        backupPath,
        destinationPath: protectedPath,
        expectedSHA256: backupResult.sha256,
        confirmOfflineRestore: true,
        overwrite: true
      });

      assert.equal(result.success, true);

      const verification = await verifySQLiteBackup(
        protectedPath
      );

      assert.equal(verification.valid, true);
    }
  );

  await test(
    "Reject a corrupted backup file",
    async () => {
      writeFileSync(corruptPath, "not-a-sqlite-database");

      await assert.rejects(
        () => verifySQLiteBackup(corruptPath)
      );

      await assert.rejects(
        () => restoreService.restoreDatabase({
          backupPath: corruptPath,
          destinationPath: join(directory, "bad-restore.sqlite"),
          confirmOfflineRestore: true
        })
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
