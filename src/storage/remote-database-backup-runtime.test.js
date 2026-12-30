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
