import { createHash } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabaseBackupSuite } from "./database-backup-suite.js";

function createDatabase(path, storeType) {
  const database = new DatabaseSync(path);
  if (storeType === "core") {
    database.exec(`
      CREATE TABLE database_collections (id TEXT PRIMARY KEY);
      CREATE TABLE database_records (id TEXT PRIMARY KEY);
      INSERT INTO database_collections (id) VALUES ('collection-1');
      INSERT INTO database_records (id) VALUES ('record-1');
    `);
  } else {
    database.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO users (id, value) VALUES ('one', 'users');
    `);
  }
  return database;
}

test("backs up every registered SQLite store and reports exact coverage", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-suite-"));
  const corePath = join(directory, "core.sqlite");
  const usersPath = join(directory, "users.sqlite");
  const core = createDatabase(corePath, "core");
  const users = createDatabase(usersPath, "users");

  const suite = createDatabaseBackupSuite({
    backupDirectory: join(directory, "backups"),
    environment: {
      BALABASE_BACKUP_ENABLED: "true",
      BALABASE_BACKUP_INTERVAL_MS: "5000",
      BALABASE_BACKUP_KEEP_LAST: "3",
      BALABASE_BACKUP_MAX_AGE_DAYS: "7"
    },
    targets: [
      { id: "core", adapter: { database: core }, sourcePath: corePath },
      { id: "users", adapter: { database: users }, sourcePath: usersPath }
    ]
  });

  try {
    const result = await suite.runOnce();
    assert.equal(result.success, true, JSON.stringify(result.errors));
    assert.equal(Object.keys(result.results).length, 2);
    assert.equal(suite.getStatus().targetCount, 2);
    assert.equal(suite.getStatus().scope, "registered_sqlite_databases");
    assert.equal(suite.getStatus().fileContentsIncluded, false);
    assert.equal(suite.getStatus().persistentStorageConfigured, false);
    assert.equal(suite.getStatus().remoteStorageConfigured, false);
    assert.equal(suite.getStatus().remoteStorageVerified, false);

    for (const id of ["core", "users"]) {
      const backup = result.results[id].backup;
      assert.equal(existsSync(backup.backupPath), true);
      assert.equal(backup.success, true);
    }
  } finally {
    await suite.close();
    core.close();
    users.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("supports upload-only remote storage while remote retention remains disabled", async () => {
  const directory=mkdtempSync(join(tmpdir(),"balabase-backup-suite-upload-only-"));
  const path=join(directory,"core.sqlite"),database=createDatabase(path,"core");
  const uploads=[];
  const objectStorage={async putObject({key,body}){const bytes=Buffer.from(body);uploads.push({key,bytes});return{key,sizeBytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};}};
  const suite=createDatabaseBackupSuite({backupDirectory:join(directory,"backups"),objectStorage,environment:{BALABASE_BACKUP_ENABLED:"true"},targets:[{id:"core",adapter:{database},sourcePath:path}]});
  try {
    const result=await suite.runOnce();
    assert.equal(result.success,true,JSON.stringify(result.errors));
    assert.equal(uploads.length,1);
    assert.equal(suite.getStatus().persistentStorageConfigured,true);
    assert.equal(suite.getStatus().remoteStorageConfigured,true);
    assert.equal(suite.getStatus().remoteWriteVerified,true);
    assert.equal(suite.getStatus().remoteReadVerified,false);
    assert.equal(suite.getStatus().remoteStorageVerified,false);
    assert.equal(suite.getStatus().remoteRetentionEnabled,false);
    assert.equal(suite.getStatus().remoteRetentionAvailable,false);
  } finally {await suite.close();database.close();rmSync(directory,{recursive:true,force:true});}
});

test("rejects duplicate backup target IDs", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-suite-invalid-"));
  const path = join(directory, "one.sqlite");
  const database = createDatabase(path, "users");

  try {
    assert.throws(() => createDatabaseBackupSuite({
      backupDirectory: join(directory, "backups"),
      targets: [
        { id: "core", adapter: { database }, sourcePath: path },
        { id: "core", adapter: { database }, sourcePath: path }
      ]
    }), /Duplicate backup target ID/);
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects targets without a connected SQLite database", () => {
  assert.throws(() => createDatabaseBackupSuite({
    backupDirectory: "/tmp/balabase-backups",
    targets: [{ id: "core", adapter: {}, sourcePath: "/tmp/core.sqlite" }]
  }), /connected SQLite database/);
});
