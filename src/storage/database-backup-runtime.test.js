import { createHash } from "node:crypto";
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

test("executes remote retention after a verified backup only when enabled", async () => {
  const directory=mkdtempSync(join(tmpdir(),"balabase-remote-retention-"));
  const sourcePath=join(directory,"core.sqlite");
  const database=new DatabaseSync(sourcePath);
  const now=new Date("2026-12-27T00:00:00Z"), deleted=[];
  const objects=[{key:"database/core/old.sqlite",lastModified:"2026-10-01T00:00:00Z",sizeBytes:10}];
  const storage={
    async putObject({key,body}) { const bytes=Buffer.from(body); objects.push({key,lastModified:now.toISOString(),sizeBytes:bytes.length}); return {key,sizeBytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")}; },
    async listAllObjects({prefix}) { return objects.filter(item=>item.key.startsWith(prefix)); },
    async deleteObject({key}) { deleted.push(key); const i=objects.findIndex(item=>item.key===key); if(i>=0) objects.splice(i,1); }
  };
  try {
    database.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, data_json TEXT NOT NULL); INSERT INTO database_collections VALUES (\u0027c1\u0027,\u0027sample\u0027); INSERT INTO database_records VALUES (\u0027r1\u0027,\u0027c1\u0027,\u0027synthetic\u0027);");
    const runtime=createDatabaseBackupRuntime({adapter:{database},sourcePath,backupDirectory:join(directory,"backups"),objectStorage:storage,targetId:"core",clock:()=>now,environment:{BALABASE_BACKUP_ENABLED:"true",BALABASE_BACKUP_KEEP_LAST:"1",BALABASE_BACKUP_MAX_AGE_DAYS:"30",BALABASE_TIGRIS_REMOTE_RETENTION_ENABLED:"true"}});
    const result=await runtime.runOnce();
    assert.equal(result.success,true);
    assert.deepEqual(deleted,["database/core/old.sqlite"]);
    assert.equal(runtime.getStatus().remoteRetentionEnabled,true);
    assert.equal(runtime.getStatus().lastRemoteRetentionError,null);
    assert.equal(runtime.getStatus().lastRemoteRetentionResults[0].deleted.length,1);
    await runtime.close();
  } finally { database.close(); rmSync(directory,{recursive:true,force:true}); }
});

test("verifies a remote database backup by reading the exact uploaded object back", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-remote-readback-"));
  const sourcePath = join(directory, "core.sqlite");
  const database = new DatabaseSync(sourcePath);
  const objects = new Map();
  const objectStorage = {
    async putObject({ key, body }) {
      const bytes = Buffer.from(body);
      objects.set(key, bytes);
      return { key, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    },
    async getObject({ key }) {
      const body = objects.get(key);
      return { key, body, sizeBytes: body.length, sha256: createHash("sha256").update(body).digest("hex") };
    }
  };
  try {
    database.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, data_json TEXT NOT NULL);");
    const runtime = createDatabaseBackupRuntime({
      adapter: { database },
      sourcePath,
      backupDirectory: join(directory, "backups"),
      objectStorage,
      targetId: "core",
      environment: { BALABASE_BACKUP_ENABLED: "true" }
    });
    const result = await runtime.runOnce();
    assert.equal(result.success, true);
    assert.equal(runtime.getStatus().remoteStorageConfigured, true);
    assert.equal(runtime.getStatus().remoteWriteVerified, true);
    assert.equal(runtime.getStatus().remoteReadVerified, true);
    assert.equal(runtime.getStatus().remoteStorageVerified, true);
    await runtime.close();
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps upload-only object storage compatible when remote retention is disabled", async () => {
  const directory=mkdtempSync(join(tmpdir(),"balabase-upload-only-storage-"));
  const sourcePath=join(directory,"core.sqlite"),database=new DatabaseSync(sourcePath);
  const storage={async putObject({key,body}){const bytes=Buffer.from(body);return{key,sizeBytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};}};
  try {
    database.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, data_json TEXT NOT NULL);");
    const runtime=createDatabaseBackupRuntime({adapter:{database},sourcePath,backupDirectory:join(directory,"backups"),objectStorage:storage,environment:{BALABASE_BACKUP_ENABLED:"true"}});
    const result=await runtime.runOnce();
    assert.equal(result.success,true);
    assert.equal(runtime.getStatus().persistentStorageConfigured,true);
    assert.equal(runtime.getStatus().remoteStorageConfigured,true);
    assert.equal(runtime.getStatus().remoteWriteVerified,true);
    assert.equal(runtime.getStatus().remoteReadVerified,false);
    assert.equal(runtime.getStatus().remoteStorageVerified,false);
    assert.equal(runtime.getStatus().remoteRetentionEnabled,false);
    assert.equal(runtime.getStatus().remoteRetentionAvailable,false);
    await runtime.close();
  } finally {database.close();rmSync(directory,{recursive:true,force:true});}
});

test("rejects enabled remote retention without configured object storage", () => {
  assert.throws(()=>createDatabaseBackupRuntime({adapter:{database:{prepare(){}}},sourcePath:"/tmp/core.sqlite",environment:{BALABASE_TIGRIS_REMOTE_RETENTION_ENABLED:"true"}}),/requires configured remote object storage/);
});