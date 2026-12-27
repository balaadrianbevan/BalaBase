import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  mkdtempSync,
  rmSync,
  existsSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabaseBackupRuntime } from "./database-backup-runtime.js";

test("creates, verifies, manifests and retains a core database backup", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-runtime-"));
  const sourcePath = join(directory, "core.sqlite");
  const backupDirectory = join(directory, "backups");
  const database = new DatabaseSync(sourcePath);

  try {
    database.exec(`
      CREATE TABLE database_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE database_records (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      INSERT INTO database_collections (id, name) VALUES ('collection-1', 'sample');
      INSERT INTO database_records (id, collection_id, data_json)
      VALUES ('record-1', 'collection-1', '{"value":"preserved"}');
    `);

    const runtime = createDatabaseBackupRuntime({
      adapter: { database },
      sourcePath,
      backupDirectory,
      environment: {
        BALABASE_BACKUP_ENABLED: "true",
        BALABASE_BACKUP_INTERVAL_MS: "5000",
        BALABASE_BACKUP_KEEP_LAST: "3",
        BALABASE_BACKUP_MAX_AGE_DAYS: "7"
      },
      afterBackup: async ({ backup, manifestEntry, retainedEntries }) => {
        assert.equal(backup.success, true);
        assert.equal(typeof manifestEntry.id, "string");
        assert.equal(
          retainedEntries.some(entry => entry.id === manifestEntry.id),
          true
        );
        return {
          success: true,
          snapshotId: manifestEntry.id
        };
      }
    });

    const result = await runtime.runOnce();
    assert.equal(result.success, true);
    assert.equal(runtime.manifest.listBackups().length, 1);
    assert.equal(existsSync(result.backup.backupPath), true);
    assert.equal(runtime.getStatus().scope, "core_database_only");
    assert.equal(runtime.getStatus().persistentStorageConfigured, false);
    assert.ok(runtime.getStatus().lastSuccessAt);
    assert.equal(runtime.getStatus().fileContentsIncluded, true);
    assert.equal(
      runtime.getStatus().fileSnapshot.snapshotId,
      result.manifestEntry.id
    );

    await runtime.close();
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("does not start scheduled backups when explicitly disabled", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-disabled-"));
  const sourcePath = join(directory, "core.sqlite");
  const database = new DatabaseSync(sourcePath);

  try {
    database.exec(`
      CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, data_json TEXT NOT NULL);
    `);

    const runtime = createDatabaseBackupRuntime({
      adapter: { database },
      sourcePath,
      backupDirectory: join(directory, "backups"),
      environment: { BALABASE_BACKUP_ENABLED: "false" }
    });

    assert.equal(runtime.start(), false);
    assert.equal(runtime.getStatus().scheduled, false);
    await runtime.close();
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects invalid backup environment values", () => {
  assert.throws(
    () => createDatabaseBackupRuntime({
      adapter: { database: { prepare() {} } },
      sourcePath: "/tmp/core.sqlite",
      environment: {
        BALABASE_BACKUP_ENABLED: "sometimes"
      }
    }),
    /BALABASE_BACKUP_ENABLED/
  );
});
