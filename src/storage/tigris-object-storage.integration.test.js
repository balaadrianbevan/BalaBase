import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createDatabaseBackupRuntime } from "./database-backup-runtime.js";

test("uploads a verified SQLite backup to the configured remote object store", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-runtime-"));
  const sourcePath = join(root, "core.sqlite");
  const database = new DatabaseSync(sourcePath);
  database.exec(`
    CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, data_json TEXT NOT NULL);
    INSERT INTO database_collections VALUES ('c1', 'sample');
    INSERT INTO database_records VALUES ('r1', 'c1', '{"value":"synthetic"}');
  `);
  const uploads = [];
  const objectStorage = {
    async putObject({ key, body }) {
      const bytes = Buffer.from(body);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      uploads.push({ key, bytes, sha256 });
      return { success: true, key, sizeBytes: bytes.length, sha256 };
    }
  };
  const runtime = createDatabaseBackupRuntime({
    adapter: { database },
    sourcePath,
    backupDirectory: join(root, "backups"),
    objectStorage,
    targetId: "core",
    environment: { BALABASE_BACKUP_ENABLED: "true" }
  });
  try {
    const result = await runtime.runOnce();
    assert.equal(result.success, true);
    assert.equal(uploads.length, 1);
    assert.match(uploads[0].key, /^database\/core\/balabase-/);
    assert.equal(uploads[0].sha256, result.backup.sha256);
    assert.equal(result.backup.remoteObject.key, uploads[0].key);
    assert.equal(runtime.getStatus().persistentStorageConfigured, true);
    assert.equal(runtime.getStatus().remoteStorageProvider, "tigris");
  } finally {
    await runtime.close();
    database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
