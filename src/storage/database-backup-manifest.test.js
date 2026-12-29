/*
 * BALABASE DATABASE BACKUP MANIFEST TESTS
 * Version: 1.9.3
 *
 * Tests asynchronous backup recording,
 * persistent metadata, integrity verification,
 * duplicate rejection and safe removal.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  DatabaseBackupManifest
} from "./database-backup-manifest.js";

let temporaryDirectory;

function createValidBackup(
  fileName = "backup.sqlite"
) {
  const backupPath = join(
    temporaryDirectory,
    fileName
  );

  const database = new DatabaseSync(backupPath);

  try {
    database.exec(`
      CREATE TABLE database_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );

      CREATE TABLE database_records (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE balabase_recovery_watermark (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        committed_sequence INTEGER NOT NULL,
        last_transaction_id TEXT,
        committed_at TEXT
      );
      INSERT INTO balabase_recovery_watermark VALUES (1, 7, 'tx-backup-7', '2026-12-28T10:00:00.000Z');

      CREATE TABLE balabase_recovery_write_history_state (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        complete_from_sequence INTEGER NOT NULL,
        history_version INTEGER NOT NULL
      );
      INSERT INTO balabase_recovery_write_history_state VALUES (1, 0, 1);

      CREATE TABLE balabase_recovery_write_events (
        committed_sequence INTEGER PRIMARY KEY,
        transaction_id TEXT NOT NULL UNIQUE,
        committed_at TEXT NOT NULL
      );
      WITH RECURSIVE seq(n) AS (
        SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 7
      )
      INSERT INTO balabase_recovery_write_events
      SELECT n, 'tx-backup-' || n, '2026-12-28T10:00:00.000Z'
      FROM seq;
    `);
  } finally {
    database.close();
  }

  return backupPath;
}

function createManifest() {
  return new DatabaseBackupManifest({
    manifestPath: join(
      temporaryDirectory,
      "backup-manifest.json"
    )
  });
}

test.beforeEach(() => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-manifest-test-")
  );
});

test.afterEach(() => {
  rmSync(
    temporaryDirectory,
    {
      recursive: true,
      force: true
    }
  );
});

test(
  "records a verified SQLite backup",
  async () => {
    const manifest = createManifest();
    const backupPath = createValidBackup();

    const entry = await manifest.recordBackup({
      backupPath
    });

    assert.equal(entry.backupPath, backupPath);

    assert.match(
      entry.sha256,
      /^[a-f0-9]{64}$/
    );

    assert.equal(
      entry.integrityCheck,
      true
    );

    assert.deepEqual(entry.recoveryWatermark, {
      version: 1,
      sequence: 7,
      lastTransactionId: "tx-backup-7",
      committedAt: "2026-12-28T10:00:00.000Z",
      historyVersion: 1,
      historyCompleteFromSequence: 0
    });

    assert.equal(
      manifest.listBackups().length,
      1
    );
  }
);

test(
  "persists manifest entries between instances",
  async () => {
    const first = createManifest();
    const backupPath = createValidBackup();

    await first.recordBackup({
      backupPath
    });

    const second = createManifest();

    assert.equal(
      second.listBackups().length,
      1
    );
  }
);

test(
  "rejects duplicate backup paths",
  async () => {
    const manifest = createManifest();
    const backupPath = createValidBackup();

    await manifest.recordBackup({
      backupPath
    });

    await assert.rejects(
      () => manifest.recordBackup({
        backupPath
      }),
      /already recorded/
    );
  }
);

test(
  "rejects an invalid SQLite backup",
  async () => {
    const manifest = createManifest();

    const invalidPath = join(
      temporaryDirectory,
      "invalid.sqlite"
    );

    writeFileSync(
      invalidPath,
      "not a SQLite database"
    );

    await assert.rejects(
      () => manifest.recordBackup({
        backupPath: invalidPath
      })
    );
  }
);

test(
  "verifies an entry and detects matching hash",
  async () => {
    const manifest = createManifest();
    const backupPath = createValidBackup();

    const entry = await manifest.recordBackup({
      backupPath
    });

    const result = await manifest.verifyEntry(
      entry.id
    );

    assert.equal(result.valid, true);
    assert.equal(result.hashMatches, true);
    assert.equal(result.id, entry.id);
  }
);

test(
  "removes manifest entries by ID",
  async () => {
    const manifest = createManifest();

    const entry = await manifest.recordBackup({
      backupPath: createValidBackup()
    });

    const result = manifest.removeBackups([
      entry.id
    ]);

    assert.equal(result.removedCount, 1);

    assert.equal(
      manifest.listBackups().length,
      0
    );
  }
);

test(
  "rejects invalid manifest IDs",
  () => {
    const manifest = createManifest();

    assert.throws(
      () => manifest.removeBackups(
        "not-an-array"
      ),
      /array/
    );
  }
);
