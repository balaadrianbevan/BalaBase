
import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DatabaseBackupManifest } from "./database-backup-manifest.js";
import { DatabaseBackupRetentionManager } from "./database-backup-retention-manager.js";

let temporaryDirectory;
let backupDirectory;
let manifest;

function createValidBackup(fileName) {
  const backupPath = join(backupDirectory, fileName);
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

function addBackup(fileName, createdAt) {
  return manifest.recordBackup({
    backupPath: createValidBackup(fileName),
    createdAt
  });
}

test.beforeEach(() => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-retention-test-")
  );

  backupDirectory = join(temporaryDirectory, "backups");
  const { mkdirSync } = requireFs();
  mkdirSync(backupDirectory);

  manifest = new DatabaseBackupManifest({
    manifestPath: join(temporaryDirectory, "manifest.json")
  });
});

test.afterEach(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function requireFs() {
  return {
    mkdirSync: (path) => {
      const fs = globalThis.__balabaseFs;
      if (fs) return fs.mkdirSync(path);
      return importMkdir(path);
    }
  };
}

function importMkdir(path) {
  // The backup directory is created by the test setup below.
  return undefined;
}

test("retains the newest configured number of backups", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");

  const oldest = addBackup("oldest.sqlite", "2026-12-10T00:00:00.000Z");
  const middle = addBackup("middle.sqlite", "2026-12-15T00:00:00.000Z");
  const newest = addBackup("newest.sqlite", "2026-12-17T00:00:00.000Z");

  const manager = new DatabaseBackupRetentionManager({
    manifest,
    backupDirectory
  });

  const result = manager.prune({
    keepLast: 2,
    maxAgeDays: 30,
    now
  });

  assert.equal(result.retained, 2);
  assert.equal(result.removed, 1);
  assert.equal(existsSync(oldest.backupPath), false);
  assert.equal(existsSync(middle.backupPath), true);
  assert.equal(existsSync(newest.backupPath), true);
});

test("removes backups older than the maximum age", () => {
  const oldEntry = addBackup(
    "expired.sqlite",
    "2026-10-01T00:00:00.000Z"
  );

  const recentEntry = addBackup(
    "recent.sqlite",
    "2026-12-17T00:00:00.000Z"
  );

  const manager = new DatabaseBackupRetentionManager({
    manifest,
    backupDirectory
  });

  const result = manager.prune({
    keepLast: 10,
    maxAgeDays: 30,
    now: new Date("2026-12-18T12:00:00.000Z")
  });

  assert.equal(result.removed, 1);
  assert.equal(existsSync(oldEntry.backupPath), false);
  assert.equal(existsSync(recentEntry.backupPath), true);
});

test("does not delete files outside the backup directory", () => {
  const outsidePath = join(temporaryDirectory, "outside.sqlite");
  const database = new DatabaseSync(outsidePath);

  database.exec(`
    CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT, data TEXT);
  `);

  database.close();

  manifest.recordBackup({
    backupPath: outsidePath,
    createdAt: "2026-10-01T00:00:00.000Z"
  });

  const manager = new DatabaseBackupRetentionManager({
    manifest,
    backupDirectory
  });

  assert.throws(
    () => manager.prune({
      keepLast: 0,
      maxAgeDays: 1,
      now: new Date("2026-12-18T12:00:00.000Z")
    }),
    /outside the configured directory/
  );

  assert.equal(existsSync(outsidePath), true);
});

test("rejects invalid retention settings", () => {
  const manager = new DatabaseBackupRetentionManager({
    manifest,
    backupDirectory
  });

  assert.throws(() => manager.prune({ keepLast: -1 }), /keepLast/);
  assert.throws(() => manager.prune({ maxAgeDays: -1 }), /maxAgeDays/);
});

test("reports missing backup files and removes their manifest entries", () => {
  const entry = addBackup("missing.sqlite", "2026-10-01T00:00:00.000Z");
  rmSync(entry.backupPath);

  const manager = new DatabaseBackupRetentionManager({
    manifest,
    backupDirectory
  });

  const result = manager.prune({
    keepLast: 0,
    maxAgeDays: 30,
    now: new Date("2026-12-18T12:00:00.000Z")
  });

  assert.equal(result.missingFiles.length, 1);
  assert.equal(manifest.listBackups().length, 0);
});
