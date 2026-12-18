
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DatabaseBackupManifest } from "./database-backup-manifest.js";
import { DatabaseRecoveryDrill } from "./database-recovery-drill.js";

let temporaryDirectory;
let backupPath;
let manifest;

function createValidBackup() {
  backupPath = join(temporaryDirectory, "recovery-source.sqlite");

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

    INSERT INTO database_collections (id, name)
    VALUES ('collection-1', 'recovery-test');

    INSERT INTO database_records (id, collection_id, data)
    VALUES ('record-1', 'collection-1', '{"message":"recovery test"}');
  `);

  database.close();
  return backupPath;
}

test.beforeEach(() => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-recovery-test-")
  );

  manifest = new DatabaseBackupManifest({
    manifestPath: join(temporaryDirectory, "manifest.json")
  });

  createValidBackup();
});

test.afterEach(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("restores and verifies the latest recorded backup", async () => {
  const entry = manifest.recordBackup({ backupPath });

  const drill = new DatabaseRecoveryDrill({
    manifest,
    temporaryDirectory
  });

  const result = await drill.run();

  assert.equal(result.success, true);
  assert.equal(result.backupId, entry.id);
  assert.equal(result.sha256, entry.sha256);
  assert.equal(result.integrityCheck, "ok");
});

test("rejects a recovery drill when no backups are recorded", async () => {
  const drill = new DatabaseRecoveryDrill({
    manifest,
    temporaryDirectory
  });

  await assert.rejects(
    () => drill.run(),
    /no backups are recorded/
  );
});

test("rejects a backup that changes after it was recorded", async () => {
  manifest.recordBackup({ backupPath });

  const database = new DatabaseSync(backupPath);
  database.exec(`
    INSERT INTO database_collections (id, name)
    VALUES ('collection-2', 'changed-after-recording');
  `);
  database.close();

  const drill = new DatabaseRecoveryDrill({
    manifest,
    temporaryDirectory
  });

  await assert.rejects(
    () => drill.run(),
    /integrity or recorded hash verification failed/
  );
});

test("rejects an unknown backup ID", async () => {
  manifest.recordBackup({ backupPath });

  const drill = new DatabaseRecoveryDrill({
    manifest,
    temporaryDirectory
  });

  await assert.rejects(
    () => drill.run({ backupId: "unknown-backup-id" }),
    /requested backup was not found/
  );
});
