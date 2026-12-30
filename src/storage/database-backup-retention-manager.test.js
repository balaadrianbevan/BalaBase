/*
 * BALABASE DATABASE BACKUP RETENTION TESTS
 * Version: 1.9.3
 *
 * Tests asynchronous backup creation,
 * retention limits, age limits,
 * directory protection and missing files.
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
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  DatabaseBackupManifest
} from "./database-backup-manifest.js";

import {
  DatabaseBackupRetentionManager
} from "./database-backup-retention-manager.js";

let temporaryDirectory;
let backupDirectory;
let manifest;

function createValidBackup(fileName) {
  const backupPath = join(
    backupDirectory,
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

async function addBackup(fileName, createdAt) {
  return await manifest.recordBackup({
    backupPath: createValidBackup(fileName),
    createdAt
  });
}

function createManager() {
  return new DatabaseBackupRetentionManager({
    manifest,
    backupDirectory
  });
}

test.beforeEach(() => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-retention-test-")
  );

  backupDirectory = join(
    temporaryDirectory,
    "backups"
  );

  mkdirSync(backupDirectory);

  manifest = new DatabaseBackupManifest({
    manifestPath: join(
      temporaryDirectory,
      "manifest.json"
    )
  });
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
  "retains the newest configured number of backups",
  async () => {
    const now = new Date(
      "2026-12-18T12:00:00.000Z"
    );

    const oldest = await addBackup(
      "oldest.sqlite",
      "2026-12-10T00:00:00.000Z"
    );

    const middle = await addBackup(
      "middle.sqlite",
      "2026-12-15T00:00:00.000Z"
    );

    const newest = await addBackup(
      "newest.sqlite",
      "2026-12-17T00:00:00.000Z"
    );

    const result = createManager().prune({
      keepLast: 2,
      maxAgeDays: 30,
      now
    });

    assert.equal(result.retained, 2);
    assert.equal(result.removed, 1);

    assert.equal(
      existsSync(oldest.backupPath),
      false
    );

    assert.equal(
      existsSync(middle.backupPath),
      true
    );

    assert.equal(
      existsSync(newest.backupPath),
      true
    );
  }
);

test(
  "removes backups older than the maximum age",
  async () => {
    const oldEntry = await addBackup(
      "expired.sqlite",
      "2026-10-01T00:00:00.000Z"
    );

    const recentEntry = await addBackup(
      "recent.sqlite",
      "2026-12-17T00:00:00.000Z"
    );

    const result = createManager().prune({
      keepLast: 10,
      maxAgeDays: 30,
      now: new Date(
        "2026-12-18T12:00:00.000Z"
      )
    });

    assert.equal(result.removed, 1);

    assert.equal(
      existsSync(oldEntry.backupPath),
      false
    );

    assert.equal(
      existsSync(recentEntry.backupPath),
      true
    );
  }
);

test(
  "does not delete files outside the backup directory",
  async () => {
    const outsidePath = join(
      temporaryDirectory,
      "outside.sqlite"
    );

    const database = new DatabaseSync(outsidePath);

    try {
      database.exec(`
        CREATE TABLE database_collections (
          id TEXT PRIMARY KEY,
          name TEXT
        );

        CREATE TABLE database_records (
          id TEXT PRIMARY KEY,
          collection_id TEXT,
          data TEXT
        );
      `);
    } finally {
      database.close();
    }

    await manifest.recordBackup({
      backupPath: outsidePath,
      createdAt: "2026-10-01T00:00:00.000Z"
    });

    assert.throws(
      () => createManager().prune({
        keepLast: 0,
        maxAgeDays: 1,
        now: new Date(
          "2026-12-18T12:00:00.000Z"
        )
      }),
      /outside the configured directory/
    );

    assert.equal(
      existsSync(outsidePath),
      true
    );
  }
);

test(
  "rejects invalid retention settings",
  () => {
    const manager = createManager();

    assert.throws(
      () => manager.prune({
        keepLast: -1
      }),
      /keepLast/
    );

    assert.throws(
      () => manager.prune({
        maxAgeDays: -1
      }),
      /maxAgeDays/
    );
  }
);

test("deletes remote backup objects before pruning local manifest entries", async () => {
  const entry = await addBackup(
    "remote-pruned.sqlite",
    "2026-10-01T00:00:00.000Z"
  );
  manifest.recordRemoteBackup(entry.id, {
    success: true,
    objectKey: "balabase/database-backups/remote-pruned.sqlite",
    sha256: entry.sha256,
    sizeBytes: entry.sizeBytes,
    verifiedAt: "2026-10-01T01:00:00.000Z"
  });
  const deleted = [];
  const manager = new DatabaseBackupRetentionManager({
    manifest, backupDirectory,
    remoteStorage: {
      async deleteObject({ key }) { deleted.push(key); return { deleted: true }; }
    }
  });
  const result = await manager.pruneWithRemote({
    keepLast: 0, maxAgeDays: 1,
    now: new Date("2026-12-18T12:00:00.000Z")
  });
  assert.deepEqual(deleted, ["balabase/database-backups/remote-pruned.sqlite"]);
  assert.equal(result.removedRemoteObjects.length, 1);
  assert.equal(existsSync(entry.backupPath), false);
  assert.equal(manifest.listBackups().length, 0);
});

test("keeps local backup and manifest when remote retention deletion fails", async () => {
  const entry = await addBackup(
    "remote-delete-failure.sqlite",
    "2026-10-01T00:00:00.000Z"
  );
  manifest.recordRemoteBackup(entry.id, {
    success: true,
    objectKey: "balabase/database-backups/remote-delete-failure.sqlite",
    sha256: entry.sha256,
    sizeBytes: entry.sizeBytes,
    verifiedAt: "2026-10-01T01:00:00.000Z"
  });
  const manager = new DatabaseBackupRetentionManager({
    manifest, backupDirectory,
    remoteStorage: {
      async deleteObject() { throw new Error("provider unavailable"); }
    }
  });
  await assert.rejects(() => manager.pruneWithRemote({
    keepLast: 0, maxAgeDays: 1,
    now: new Date("2026-12-18T12:00:00.000Z")
  }), /provider unavailable/);
  assert.equal(existsSync(entry.backupPath), true);
  assert.equal(manifest.listBackups().length, 1);
});

test("refuses to orphan remote backup objects during local retention", async () => {
  const entry = await addBackup(
    "remote-retained.sqlite",
    "2026-10-01T00:00:00.000Z"
  );
  manifest.recordRemoteBackup(entry.id, {
    success: true,
    objectKey: "balabase/database-backups/remote-retained.sqlite",
    sha256: entry.sha256,
    sizeBytes: entry.sizeBytes,
    verifiedAt: "2026-10-01T01:00:00.000Z"
  });
  assert.throws(
    () => createManager().prune({
      keepLast: 0,
      maxAgeDays: 1,
      now: new Date("2026-12-18T12:00:00.000Z")
    }),
    /Remote backup objects must be deleted/
  );
  assert.equal(existsSync(entry.backupPath), true);
  assert.equal(manifest.listBackups().length, 1);
});

test(
  "reports missing backup files and removes their manifest entries",
  async () => {
    const entry = await addBackup(
      "missing.sqlite",
      "2026-10-01T00:00:00.000Z"
    );

    rmSync(entry.backupPath);

    const result = createManager().prune({
      keepLast: 0,
      maxAgeDays: 30,
      now: new Date(
        "2026-12-18T12:00:00.000Z"
      )
    });

    assert.equal(
      result.missingFiles.length,
      1
    );

    assert.equal(
      manifest.listBackups().length,
      0
    );
  }
);
