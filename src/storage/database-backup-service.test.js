
/*
 * BALABASE DATABASE BACKUP SERVICE TESTS
 * Version: 1.0.0
 *
 * Tests SQLite online backup creation,
 * integrity verification, destination protection
 * and failure cleanup.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { DatabaseBackupService } from "./database-backup-service.js";
import { verifySQLiteBackup } from "./database-backup-integrity.js";

let temporaryDirectory;
let sourcePath;
let backupDirectory;
let destinationPath;
let database;
let service;

function createDatabase(path, includeRequiredTables = true) {
  const db = new DatabaseSync(path);

  if (includeRequiredTables) {
    db.exec(`
      CREATE TABLE database_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );

      CREATE TABLE database_records (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        data TEXT NOT NULL
      );
    `);
  } else {
    db.exec(`
      CREATE TABLE unrelated_table (
        id TEXT PRIMARY KEY
      );
    `);
  }

  return db;
}

function createOptions(overrides = {}) {
  return {
    adapter: { database },
    sourcePath,
    destinationPath,
    rate: 100,
    ...overrides
  };
}

test.beforeEach(() => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-backup-service-test-")
  );

  backupDirectory = join(
    temporaryDirectory,
    "backups"
  );

  mkdirSync(backupDirectory);

  sourcePath = join(
    temporaryDirectory,
    "source.sqlite"
  );

  destinationPath = join(
    backupDirectory,
    "backup.sqlite"
  );

  database = createDatabase(sourcePath);
  service = new DatabaseBackupService();
});

test.afterEach(() => {
  if (database) {
    database.close();
    database = null;
  }

  rmSync(temporaryDirectory, {
    recursive: true,
    force: true
  });
});

test(
  "creates a valid SQLite backup",
  async () => {
    const result = await service.createBackup(
      createOptions()
    );

    assert.equal(result.success, true);
    assert.equal(result.backupPath, destinationPath);
    assert.equal(typeof result.pagesTransferred, "number");
    assert.equal(typeof result.sizeBytes, "number");
    assert.equal(typeof result.sha256, "string");
    assert.equal(result.integrityCheck, true);
    assert.equal(existsSync(destinationPath), true);

    const verification = await verifySQLiteBackup(
      destinationPath
    );

    assert.equal(verification.valid, true);
    assert.equal(
      verification.sha256,
      result.sha256
    );
  }
);

test(
  "rejects a missing SQLite adapter",
  async () => {
    await assert.rejects(
      service.createBackup(
        createOptions({ adapter: null })
      ),
      /connected SQLite adapter/
    );
  }
);

test(
  "rejects an adapter without a database connection",
  async () => {
    await assert.rejects(
      service.createBackup(
        createOptions({
          adapter: {}
        })
      ),
      /connected SQLite adapter/
    );
  }
);

test(
  "rejects a missing source database",
  async () => {
    await assert.rejects(
      service.createBackup(
        createOptions({
          sourcePath: join(
            temporaryDirectory,
            "missing.sqlite"
          )
        })
      ),
      /Source database does not exist/
    );
  }
);

test(
  "rejects a destination equal to the source",
  async () => {
    await assert.rejects(
      service.createBackup(
        createOptions({
          destinationPath: sourcePath
        })
      ),
      /cannot be the source database/
    );
  }
);

test(
  "rejects invalid backup rates",
  async () => {
    for (const rate of [0, -1, 10001, 1.5]) {
      await assert.rejects(
        service.createBackup(
          createOptions({ rate })
        ),
        /Backup rate/
      );
    }
  }
);

test(
  "does not overwrite an existing destination",
  async () => {
    writeFileSync(
      destinationPath,
      "existing backup data"
    );

    await assert.rejects(
      service.createBackup(createOptions()),
      /destination already exists/
    );

    assert.equal(
      readFileSync(destinationPath, "utf8"),
      "existing backup data"
    );
  }
);

test(
  "rejects a backup that fails SQLite schema verification",
  async () => {
    database.close();
    database = null;

    // Recreate a genuinely fresh SQLite file so the
    // required tables from beforeEach cannot remain.
    unlinkSync(sourcePath);

    database = createDatabase(
      sourcePath,
      false
    );

    await assert.rejects(
      service.createBackup(createOptions()),
      /integrity verification failed/
    );

    assert.equal(
      existsSync(destinationPath),
      false
    );

    assert.deepEqual(
      readdirSync(backupDirectory),
      []
    );
  }
);

test(
  "does not leave temporary backup files after successful creation",
  async () => {
    await service.createBackup(createOptions());

    assert.deepEqual(
      readdirSync(backupDirectory),
      ["backup.sqlite"]
    );
  }
);

test(
  "rejects a missing destination path",
  async () => {
    await assert.rejects(
      service.createBackup(
        createOptions({
          destinationPath: ""
        })
      ),
      /Backup destination path is required/
    );
  }
);
