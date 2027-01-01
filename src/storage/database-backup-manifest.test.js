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


test("persists verified remote backup identity alongside the local manifest entry", async () => {
  const manifest = createManifest();
  const entry = await manifest.recordBackup({ backupPath: createValidBackup() });
  const remoteBackup = {
    success: true,
    objectKey: "balabase/database-backups/backup-remote-1.sqlite",
    sha256: entry.sha256,
    sizeBytes: entry.sizeBytes,
    verifiedAt: "2026-12-30T00:00:00.000Z"
  };
  const updated = manifest.recordRemoteBackup(entry.id, remoteBackup);
  assert.equal(updated.remoteBackup.objectKey, remoteBackup.objectKey);
  const reloaded = createManifest().listBackups()[0];
  assert.equal(reloaded.remoteBackup.sha256, entry.sha256);
});

test("rejects a remote receipt whose fingerprint does not match the local backup", async () => {
  const manifest = createManifest();
  const entry = await manifest.recordBackup({ backupPath: createValidBackup() });
  assert.throws(() => manifest.recordRemoteBackup(entry.id, {
    success: true, objectKey: "balabase/database-backups/backup.sqlite",
    sha256: "a".repeat(64), sizeBytes: entry.sizeBytes,
    verifiedAt: "2026-12-30T00:00:00.000Z"
  }), /does not match/);
});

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


test("records and re-verifies a non-core SQLite database with an explicit empty schema requirement", async () => {
  const backupPath = createValidBackup("session-store.sqlite");
  const database = new DatabaseSync(backupPath);
  database.exec("DROP TABLE database_collections; DROP TABLE database_records; CREATE TABLE sessions (token_hash TEXT PRIMARY KEY);");
  database.close();

  const manifest = createManifest();
  const entry = await manifest.recordBackup({ backupPath, requiredTables: [] });
  assert.deepEqual(entry.requiredTables, []);
  const verification = await manifest.verifyEntry(entry.id);
  assert.equal(verification.valid, true);
  assert.equal(verification.hashMatches, true);
});


test("persists the committed-write watermark found inside the backup snapshot", async () => {
  const backupPath = createValidBackup("watermarked.sqlite");
  const database = new DatabaseSync(backupPath);
  database.exec(`
    CREATE TABLE balabase_recovery_watermark (
      singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
      committed_sequence INTEGER NOT NULL CHECK(committed_sequence >= 0),
      last_transaction_id TEXT,
      committed_at TEXT
    );
    INSERT INTO balabase_recovery_watermark
      (singleton_id, committed_sequence, last_transaction_id, committed_at)
    VALUES (1, 23, 'transaction-23', '2026-12-30T12:00:00.000Z');
  `);
  database.close();

  const manifest = createManifest();
  const entry = await manifest.recordBackup({ backupPath });
  assert.equal(entry.committedWriteWatermark.sequence, 23);
  assert.equal(entry.committedWriteWatermark.lastTransactionId, "transaction-23");
  const verification = await manifest.verifyEntry(entry.id);
  assert.equal(verification.committedWriteWatermark.sequence, 23);
  assert.equal(verification.hashMatches, true);
});

test("persists encrypted remote receipt fields without storing key material", async () => {
  const manifest = createManifest();
  const entry = await manifest.recordBackup({ backupPath: createValidBackup() });
  const receipt = {
    success: true,
    objectKey: "balabase/database-backups/encrypted.sqlite.enc",
    sha256: entry.sha256,
    sizeBytes: entry.sizeBytes,
    encryption: { format: "balabase-encrypted-backup", version: 1, algorithm: "aes-256-gcm", keyId: "rotation-2027-01" },
    ciphertextSha256: "b".repeat(64),
    ciphertextSizeBytes: entry.sizeBytes + 128,
    verifiedAt: "2027-01-01T00:00:00.000Z"
  };
  manifest.recordRemoteBackup(entry.id, receipt);
  const saved = createManifest().listBackups()[0].remoteBackup;
  assert.deepEqual(saved.encryption, receipt.encryption);
  assert.equal(saved.ciphertextSha256, receipt.ciphertextSha256);
  assert.equal(saved.ciphertextSizeBytes, receipt.ciphertextSizeBytes);
  assert.equal(JSON.stringify(saved).includes("secret"), false);
});

test("rejects malformed encrypted remote receipt metadata", async () => {
  const manifest = createManifest();
  const entry = await manifest.recordBackup({ backupPath: createValidBackup() });
  assert.throws(() => manifest.recordRemoteBackup(entry.id, {
    success: true,
    objectKey: "balabase/database-backups/encrypted.sqlite.enc",
    sha256: entry.sha256,
    sizeBytes: entry.sizeBytes,
    encryption: { format: "unknown", version: 1, algorithm: "aes-256-gcm", keyId: "k1" },
    ciphertextSha256: "b".repeat(64),
    ciphertextSizeBytes: entry.sizeBytes + 128,
    verifiedAt: "2027-01-01T00:00:00.000Z"
  }), /Encrypted remote backup receipt is invalid/);
});
