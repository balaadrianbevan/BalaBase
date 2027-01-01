import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createRemoteDatabaseBackupRuntime } from "./remote-database-backup-runtime.js";

test("backup runtime refuses remote-required configuration without a provider", async () => {
  await assert.rejects(() => createRemoteDatabaseBackupRuntime({
    env: { BALABASE_BACKUP_STORAGE_PROVIDER: "tigris" },
    enabled: false
  }), /BALABASE_TIGRIS_BUCKET is required/);
});

test("backup runtime composes local backup scheduler and closes idempotently", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-backup-runtime-"));
  const databasePath = join(directory, "db.sqlite");
  const db = new DatabaseSync(databasePath);
  db.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY);");
  db.close();
  const adapter = { database: new DatabaseSync(databasePath) };
  let runtime;
  try {
    runtime = await createRemoteDatabaseBackupRuntime({
      env: {},
      enabled: true,
      remoteRequired: false,
      adapter,
      databasePath,
      backupDirectory: join(directory, "backups"),
      manifestPath: join(directory, "manifest.json")
    });
    assert.equal(runtime.getStatus().enabled, true);
    assert.equal(runtime.getStatus().remoteRequired, false);
    assert.equal(runtime.scheduler.getStatus().scheduled, true);
    assert.equal((await runtime.checkConnection()).connected, true);
    await runtime.scheduler.waitForIdle();
    assert.equal(runtime.scheduler.getStatus().running, false);
    assert.equal(runtime.manifest.listBackups().length, 1);
    assert.equal(runtime.manifest.listBackups()[0].remoteBackup, undefined);
    const backupHealth = await runtime.inspectBackupHealth();
    assert.equal(backupHealth.status, "healthy");
    assert.equal(backupHealth.backupCount, 1);
    assert.equal(backupHealth.verifiedCount, 1);
    assert.equal(await runtime.close(), true);
    assert.equal(await runtime.close(), false);
    assert.equal((await runtime.checkConnection()).connected, false);
  } finally {
    if (runtime) await runtime.close();
    adapter.database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("backup runtime rejects in-memory source databases", async () => {
  await assert.rejects(() => createRemoteDatabaseBackupRuntime({
    env: {},
    enabled: true,
    remoteRequired: false,
    adapter: { database: { prepare() {} } },
    databasePath: ":memory:"
  }), /persistent SQLite database path/);
});

test("backup health freshness window tracks the configured schedule", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-backup-health-window-"));
  const databasePath = join(directory, "db.sqlite");
  const db = new DatabaseSync(databasePath);
  db.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY);");
  db.close();
  const adapter = { database: new DatabaseSync(databasePath) };
  let runtime;
  try {
    runtime = await createRemoteDatabaseBackupRuntime({
      env: { BALABASE_DATABASE_BACKUP_INTERVAL_MS: "900000" },
      enabled: true,
      remoteRequired: false,
      adapter,
      databasePath,
      backupDirectory: join(directory, "backups"),
      manifestPath: join(directory, "manifest.json")
    });
    assert.equal(runtime.getStatus().healthMaxAgeMs, 1800000);
    await runtime.scheduler.waitForIdle();
    assert.equal((await runtime.inspectBackupHealth()).status, "healthy");
  } finally {
    if (runtime) await runtime.close();
    adapter.database.close();
    await rm(directory, { recursive: true, force: true });
  }
});


test("backup runtime executes file-content backup, retention and additional health hooks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-backup-hooks-"));
  const databasePath = join(directory, "db.sqlite");
  const db = new DatabaseSync(databasePath);
  db.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY);");
  db.close();
  const adapter = { database: new DatabaseSync(databasePath) };
  const calls = { backup: [], retention: [], health: [] };
  let runtime;
  try {
    runtime = await createRemoteDatabaseBackupRuntime({
      env: {},
      enabled: true,
      remoteRequired: false,
      adapter,
      databasePath,
      backupDirectory: join(directory, "backups"),
      manifestPath: join(directory, "manifest.json"),
      afterBackup: async context => {
        calls.backup.push(context);
        return { success: true, snapshotId: context.manifestEntry.id };
      },
      afterRetention: async context => {
        calls.retention.push(context);
        return { success: true, removed: 0 };
      },
      inspectAdditionalHealth: async context => {
        calls.health.push(context);
        return { status: "healthy", fileCount: 0 };
      }
    });
    await runtime.scheduler.waitForIdle();
    assert.equal(calls.backup.length, 1);
    assert.equal(calls.retention.length, 1);
    assert.equal(calls.backup[0].manifestEntry.id, calls.retention[0].manifestEntry.id);
    assert.equal(calls.retention[0].retainedEntries.length, 1);
    assert.equal(calls.backup[0].remoteRequired, false);
    const health = await runtime.inspectBackupHealth();
    assert.equal(health.status, "healthy");
    assert.equal(health.additional.status, "healthy");
    assert.equal(calls.health.length, 1);
  } finally {
    if (runtime) await runtime.close();
    adapter.database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("backup runtime marks additional file-content health failures as critical", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-backup-additional-health-"));
  const databasePath = join(directory, "db.sqlite");
  const db = new DatabaseSync(databasePath);
  db.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY);");
  db.close();
  const adapter = { database: new DatabaseSync(databasePath) };
  let runtime;
  try {
    runtime = await createRemoteDatabaseBackupRuntime({
      env: {},
      enabled: true,
      remoteRequired: false,
      adapter,
      databasePath,
      backupDirectory: join(directory, "backups"),
      manifestPath: join(directory, "manifest.json"),
      inspectAdditionalHealth: async () => ({
        status: "critical",
        reason: "file-content-snapshot-not-verified"
      })
    });
    await runtime.scheduler.waitForIdle();
    const health = await runtime.inspectBackupHealth();
    assert.equal(health.additional.status, "critical");
    assert.equal(health.status, "critical");
  } finally {
    if (runtime) await runtime.close();
    adapter.database.close();
    await rm(directory, { recursive: true, force: true });
  }
});


test("remote backup runtime delegates connectivity checks to the object storage contract", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-remote-health-contract-"));
  const databasePath = join(directory, "db.sqlite");
  const db = new DatabaseSync(databasePath);
  db.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY);");
  db.close();
  const adapter = { database: new DatabaseSync(databasePath) };
  let connected = true;
  let calls = 0;
  const objectStorage = {
    capabilities: { conditionalCreate: true, sha256Checksums: true },
    async checkConnection() {
      calls += 1;
      return { connected };
    },
    async putFile() { throw new Error("not used"); },
    async headObject() { return null; },
    async deleteObject() { return { deleted: true }; },
    async downloadToFile() { throw new Error("not used"); }
  };
  let runtime;
  try {
    runtime = await createRemoteDatabaseBackupRuntime({
      env: {},
      enabled: true,
      remoteRequired: true,
      objectStorage,
      adapter,
      databasePath,
      backupDirectory: join(directory, "backups"),
      manifestPath: join(directory, "manifest.json"),
      runOnStart: false
    });
    assert.deepEqual(await runtime.checkConnection(), {
      connected: true, remote: true, local: true
    });
    connected = false;
    assert.deepEqual(await runtime.checkConnection(), {
      connected: false, remote: true, local: true,
      reason: "remote-provider-unavailable"
    });
    assert.equal(calls, 2);
  } finally {
    if (runtime) await runtime.close();
    adapter.database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("remote backup encryption is opt-in, validated at startup and reported without exposing the key", async () => {
  const objectStorage = {
    capabilities: { conditionalCreate: true, sha256Checksums: true },
    async putFile() { throw new Error("not used"); },
    async headObject() { return null; },
    async deleteObject() { return { deleted: true }; },
    async downloadToFile() { throw new Error("not used"); }
  };
  await assert.rejects(() => createRemoteDatabaseBackupRuntime({
    env: { BALABASE_BACKUP_ENCRYPTION_KEY: "not-a-valid-key" },
    enabled: false, remoteRequired: true, objectStorage
  }), /canonical base64-encoded 32-byte key/);
  const key = Buffer.alloc(32, 7).toString("base64");
  const runtime = await createRemoteDatabaseBackupRuntime({
    env: {
      BALABASE_BACKUP_ENCRYPTION_KEY: key,
      BALABASE_BACKUP_ENCRYPTION_KEY_ID: "test-key-2027"
    },
    enabled: false, remoteRequired: true, objectStorage
  });
  try {
    const status = runtime.getStatus();
    assert.equal(status.remoteEncryptionEnabled, true);
    assert.equal(status.remoteEncryptionKeyId, "test-key-2027");
    assert.equal(JSON.stringify(status).includes(key), false);
  } finally {
    await runtime.close();
  }
});
