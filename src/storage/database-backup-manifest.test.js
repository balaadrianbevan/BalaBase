
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DatabaseBackupManifest } from "./database-backup-manifest.js";

let temporaryDirectory;

function createValidBackup(fileName = "backup.sqlite") {
  const backupPath = join(temporaryDirectory, fileName);
  const database = new DatabaseSync(backupPath);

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

  database.close();
  return backupPath;
}

function createManifest() {
  return new DatabaseBackupManifest({
    manifestPath: join(temporaryDirectory, "backup-manifest.json")
  });
}

test.beforeEach(() => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-manifest-test-")
  );
});

test.afterEach(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("records a verified SQLite backup", () => {
  const manifest = createManifest();
  const backupPath = createValidBackup();

  const entry = manifest.recordBackup({ backupPath });

  assert.equal(entry.backupPath, backupPath);
  assert.match(entry.sha256, /^[a-f0-9]{64}$/);
  assert.equal(manifest.listBackups().length, 1);
});

test("persists manifest entries between instances", () => {
  const first = createManifest();
  const backupPath = createValidBackup();

  first.recordBackup({ backupPath });

  const second = createManifest();

  assert.equal(second.listBackups().length, 1);
});

test("rejects duplicate backup paths", () => {
  const manifest = createManifest();
  const backupPath = createValidBackup();

  manifest.recordBackup({ backupPath });

  assert.throws(
    () => manifest.recordBackup({ backupPath }),
    /already recorded/
  );
});

test("rejects an invalid SQLite backup", () => {
  const manifest = createManifest();
  const invalidPath = join(temporaryDirectory, "invalid.sqlite");

  mkdirSync(temporaryDirectory, { recursive: true });
  const { writeFileSync } = await import("node:fs");
  writeFileSync(invalidPath, "not a SQLite database");

  assert.throws(
    () => manifest.recordBackup({ backupPath: invalidPath })
  );
});

test("verifies an entry and detects matching hash", () => {
  const manifest = createManifest();
  const backupPath = createValidBackup();
  const entry = manifest.recordBackup({ backupPath });

  const result = manifest.verifyEntry(entry.id);

  assert.equal(result.valid, true);
  assert.equal(result.hashMatches, true);
});

test("removes manifest entries by ID", () => {
  const manifest = createManifest();
  const entry = manifest.recordBackup({
    backupPath: createValidBackup()
  });

  const result = manifest.removeBackups([entry.id]);

  assert.equal(result.removedCount, 1);
  assert.equal(manifest.listBackups().length, 0);
});

test("rejects invalid manifest IDs", () => {
  const manifest = createManifest();

  assert.throws(
    () => manifest.removeBackups("not-an-array"),
    /array/
  );
});
