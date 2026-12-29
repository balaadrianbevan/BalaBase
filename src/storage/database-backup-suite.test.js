import { createHash, randomBytes } from "node:crypto";
import { encryptBackupArtifact } from "./backup-artifact-encryption.js";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabaseBackupSuite, REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES, validatePostgresPlatformSnapshot } from "./database-backup-suite.js";

function createDatabase(path, storeType) {
  const database = new DatabaseSync(path);
  if (storeType === "core") {
    database.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY); INSERT INTO database_collections VALUES ('c1'); INSERT INTO database_records VALUES ('r1'); CREATE TABLE balabase_recovery_watermark (singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1), committed_sequence INTEGER NOT NULL, last_transaction_id TEXT, committed_at TEXT); INSERT INTO balabase_recovery_watermark VALUES (1, 7, 'tx-core-7', '2026-12-28T10:00:00.000Z');");
  } else if (storeType === "file-metadata") {
    database.exec("CREATE TABLE stored_files (stored_name TEXT PRIMARY KEY, size INTEGER NOT NULL);");
  } else {
    database.exec("CREATE TABLE users (id TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO users VALUES ('one','users');");
  }
  return database;
}

test("backs up every registered SQLite store and reports exact coverage", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-suite-"));
  const corePath = join(directory, "core.sqlite"), usersPath = join(directory, "users.sqlite");
  const core = createDatabase(corePath, "core"), users = createDatabase(usersPath, "users");
  const suite = createDatabaseBackupSuite({
    backupDirectory: join(directory, "backups"),
    environment: { BALABASE_BACKUP_ENABLED: "true", BALABASE_BACKUP_INTERVAL_MS: "5000", BALABASE_BACKUP_KEEP_LAST: "3", BALABASE_BACKUP_MAX_AGE_DAYS: "7" },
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
    assert.equal(suite.getStatus().consistency, "sequential-coordinated-not-atomic");
    assert.equal(suite.getStatus().fileContentsIncluded, false);
    assert.equal(suite.getStatus().persistentStorageConfigured, false);
    assert.equal(suite.getStatus().remoteStorageConfigured, false);
    assert.equal(suite.getStatus().remoteStorageVerified, false);
    for (const id of ["core", "users"]) {
      const backup = result.results[id].backup;
      assert.equal(existsSync(backup.backupPath), true);
      assert.equal(backup.success, true);
    }
  } finally { await suite.close(); core.close(); users.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("supports upload-only remote storage when no file-metadata target is registered", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-suite-upload-only-"));
  const path = join(directory, "core.sqlite"), database = createDatabase(path, "core");
  const uploads = [];
  const objectStorage = { async putObject({ key, body }) { const bytes = Buffer.from(body); uploads.push({ key, bytes }); return { key, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }; } };
  const suite = createDatabaseBackupSuite({ backupDirectory: join(directory, "backups"), objectStorage, environment: { BALABASE_BACKUP_ENABLED: "true" }, targets: [{ id: "core", adapter: { database }, sourcePath: path }] });
  try {
    const result = await suite.runOnce();
    assert.equal(result.success, true, JSON.stringify(result.errors));
    assert.equal(uploads.length, 1);
    assert.equal(suite.getStatus().persistentStorageConfigured, true);
    assert.equal(suite.getStatus().remoteStorageConfigured, true);
    assert.equal(suite.getStatus().remoteWriteVerified, true);
    assert.equal(suite.getStatus().remoteReadVerified, false);
    assert.equal(suite.getStatus().remoteStorageVerified, false);
    assert.equal(result.backupSet, null);
  } finally { await suite.close(); database.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("publishes a complete read-after-write-verified sequential backup set", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-set-"));
  const corePath = join(directory, "core.sqlite"), metaPath = join(directory, "metadata.sqlite");
  const core = createDatabase(corePath, "core"), metadata = createDatabase(metaPath, "file-metadata");
  const objects = new Map();
  const objectStorage = {
    async putObject({ key, body }) {
      const bytes = Buffer.from(body), sha256 = createHash("sha256").update(bytes).digest("hex");
      objects.set(key, bytes);
      return { key, sizeBytes: bytes.length, sha256 };
    },
    async getObject({ key }) {
      const body = objects.get(key);
      if (!body) throw new Error("missing object " + key);
      return { key, body, sizeBytes: body.length, sha256: createHash("sha256").update(body).digest("hex") };
    }
  };
  let successfulRuns = 0;
  const suite = createDatabaseBackupSuite({
    backupDirectory: join(directory, "backups"),
    objectStorage,
    environment: { BALABASE_BACKUP_ENABLED: "true" },
    afterSuccessfulRun: async ({ backupSet }) => {
      assert.equal(backupSet.verified, true);
      assert.ok(backupSet.fileSnapshot);
      assert.equal(typeof backupSet.fileSnapshot.snapshotId, "string");
      successfulRuns++;
    },
    targets: [
      { id: "core", adapter: { database: core }, sourcePath: corePath },
      {
        id: "file-metadata", adapter: { database: metadata }, sourcePath: metaPath,
        afterBackup: async ({ backup, manifestEntry }) => {
          const key = "file-snapshots/" + manifestEntry.id + "/snapshot-manifest.json";
          const body = Buffer.from(JSON.stringify({
            version: 1, snapshotId: manifestEntry.id, remoteDatabaseBackupKey: backup.remoteObject.key,
            databaseBackupSha256: backup.sha256, files: [], uploadedFiles: [], fileCount: 0, totalBytes: 0
          }));
          await objectStorage.putObject({ key, body, contentType: "application/json" });
          return { success: true, snapshotId: manifestEntry.id, remoteSnapshot: { success: true, manifestKey: key, fileCount: 0, totalBytes: 0, uploaded: [] } };
        }
      }
    ]
  });
  try {
    const result = await suite.runOnce();
    assert.equal(result.success, true, JSON.stringify(result.errors));
    assert.equal(result.backupSet.verified, true);
    assert.equal(result.backupSet.targetCount, 2);
    assert.equal(result.backupSet.consistency.atomicSnapshot, false);
    assert.equal(successfulRuns, 1);
    assert.equal(suite.getStatus().remoteStorageVerified, true);
    const manifestObject = await objectStorage.getObject({ key: result.backupSet.key });
    const manifest = JSON.parse(manifestObject.body.toString("utf8"));
    assert.deepEqual(manifest.targets.map(item => item.targetId), ["core", "file-metadata"]);
    assert.deepEqual(manifest.targets[0].recoveryWatermark, { version: 1, sequence: 7, lastTransactionId: "tx-core-7", committedAt: "2026-12-28T10:00:00.000Z" });
    assert.equal(manifest.fileSnapshot.databaseBackupKey, manifest.targets[1].key);
    assert.deepEqual(result.backupSet.fileSnapshot, manifest.fileSnapshot);
  } finally { await suite.close(); core.close(); metadata.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("rejects duplicate backup target IDs", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-suite-invalid-"));
  const path = join(directory, "one.sqlite"), database = createDatabase(path, "users");
  try {
    assert.throws(() => createDatabaseBackupSuite({ backupDirectory: join(directory, "backups"), targets: [{ id: "core", adapter: { database }, sourcePath: path }, { id: "core", adapter: { database }, sourcePath: path }] }), /Duplicate backup target ID/);
  } finally { database.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("rejects targets without a connected SQLite database", () => {
  assert.throws(() => createDatabaseBackupSuite({ backupDirectory: "/tmp/balabase-backups", targets: [{ id: "core", adapter: {}, sourcePath: "/tmp/core.sqlite" }] }), /connected SQLite database/);
});


test("includes a read-after-write-verified PostgreSQL file-store snapshot in the platform backup-set manifest", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-backup-suite-postgres-files-"));
  const corePath = join(directory, "core.sqlite"), metaPath = join(directory, "metadata.sqlite");
  const core = createDatabase(corePath, "core"), metadata = createDatabase(metaPath, "file-metadata");
  const objects = new Map();
  const objectStorage = {
    async putObject({ key, body }) {
      const bytes = Buffer.from(body), sha256 = createHash("sha256").update(bytes).digest("hex");
      objects.set(key, bytes);
      return { key, sizeBytes: bytes.length, sha256 };
    },
    async getObject({ key }) {
      const body = objects.get(key);
      if (!body) throw new Error("missing object " + key);
      return { key, body, sizeBytes: body.length, sha256: createHash("sha256").update(body).digest("hex") };
    }
  };
  const pgSnapshot = {
    version: 1, snapshotId: "pg-file-snapshot-0001", sourceSchema: "balabase",
    consistency: "repeatable_read_read_only",
    createdAt: "2026-12-28T00:00:00.000Z",
    tables: Object.entries(REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES).map(([name, columns]) => ({
      name, columns: [...columns],
      rows: name === "balabase_recovery_watermark"
        ? [{ singleton_id: 1, committed_sequence: "0", last_transaction_id: null, committed_at: null }]
        : []
    }))
  };
  const pgBytes = Buffer.from(JSON.stringify(pgSnapshot));
  const pgSha = createHash("sha256").update(pgBytes).digest("hex");
  const encryptionKey = randomBytes(32).toString("base64");
  const postgresFileStorageBackupService = {
    async createSnapshot() {
      return { success: true, snapshotId: pgSnapshot.snapshotId, sourceSchema: pgSnapshot.sourceSchema,
        consistency: pgSnapshot.consistency, createdAt: pgSnapshot.createdAt,
        sha256: pgSha, sizeBytes: pgBytes.length, bytes: pgBytes, snapshot: pgSnapshot };
    },
    async uploadSnapshot({ snapshot }) {
      const key = "postgres-file-storage/" + snapshot.snapshotId + ".enc.json";
      const encrypted = encryptBackupArtifact(snapshot.bytes, encryptionKey);
      const uploaded = await objectStorage.putObject({ key, body: encrypted });
      return { success: true, key, sha256: uploaded.sha256, sizeBytes: uploaded.sizeBytes,
        plaintextSha256: pgSha, plaintextSizeBytes: pgBytes.length, encrypted: true, verified: true };
    }
  };
  const suite = createDatabaseBackupSuite({
    backupDirectory: join(directory, "backups"), objectStorage, postgresFileStorageBackupService,
    environment: { BALABASE_BACKUP_ENABLED: "true" },
    targets: [
      { id: "core", adapter: { database: core }, sourcePath: corePath },
      { id: "file-metadata", adapter: { database: metadata }, sourcePath: metaPath,
        afterBackup: async ({ backup, manifestEntry }) => {
          const key = "file-snapshots/" + manifestEntry.id + "/snapshot-manifest.json";
          const body = Buffer.from(JSON.stringify({ version: 1, snapshotId: manifestEntry.id,
            remoteDatabaseBackupKey: backup.remoteObject.key, databaseBackupSha256: backup.sha256,
            files: [], uploadedFiles: [], fileCount: 0, totalBytes: 0 }));
          await objectStorage.putObject({ key, body, contentType: "application/json" });
          return { success: true, snapshotId: manifestEntry.id,
            remoteSnapshot: { success: true, manifestKey: key, fileCount: 0, totalBytes: 0, uploaded: [] } };
        }
      }
    ]
  });
  try {
    const result = await suite.runOnce();
    assert.equal(result.success, true, JSON.stringify(result.errors));
    assert.equal(result.backupSet.verified, true);
    assert.deepEqual(result.backupSet.postgresFileStorageSnapshot, {
      snapshotId: pgSnapshot.snapshotId, sourceSchema: "balabase", createdAt: pgSnapshot.createdAt,
      key: "postgres-file-storage/" + pgSnapshot.snapshotId + ".enc.json",
      sha256: (await objectStorage.getObject({ key: "postgres-file-storage/" + pgSnapshot.snapshotId + ".enc.json" })).sha256,
      sizeBytes: (await objectStorage.getObject({ key: "postgres-file-storage/" + pgSnapshot.snapshotId + ".enc.json" })).sizeBytes,
      plaintextSha256: pgSha, plaintextSizeBytes: pgBytes.length, encrypted: true, verified: true
    });
    const manifestObject = await objectStorage.getObject({ key: result.backupSet.key });
    const manifest = JSON.parse(manifestObject.body.toString("utf8"));
    assert.deepEqual(manifest.postgresFileStorageSnapshot, result.backupSet.postgresFileStorageSnapshot);
    assert.deepEqual(suite.getStatus().postgresFileStorageSnapshot, result.backupSet.postgresFileStorageSnapshot);
  } finally {
    await suite.close(); core.close(); metadata.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects a PostgreSQL platform snapshot that omits required tables", () => {
  const incomplete = {
    success: true,
    snapshotId: "pg-file-snapshot-0001",
    sourceSchema: "balabase",
    consistency: "repeatable_read_read_only",
    createdAt: "2026-12-28T00:00:00.000Z",
    snapshot: {
      version: 1, snapshotId: "pg-file-snapshot-0001", sourceSchema: "balabase",
      consistency: "repeatable_read_read_only",
      createdAt: "2026-12-28T00:00:00.000Z", tables: []
    }
  };
  incomplete.bytes = Buffer.from(JSON.stringify(incomplete.snapshot));
  incomplete.sha256 = createHash("sha256").update(incomplete.bytes).digest("hex");
  incomplete.sizeBytes = incomplete.bytes.length;
  assert.throws(() => validatePostgresPlatformSnapshot(incomplete), /metadata|incomplete|invalid table contract/i);
});

test("rejects a PostgreSQL platform snapshot with a missing or invalid watermark", () => {
  const tables = Object.entries(REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES).map(([name, columns]) => ({
    name, columns: [...columns], rows: []
  }));
  const invalid = {
    success: true, snapshotId: "pg-file-snapshot-0002", sourceSchema: "balabase",
    consistency: "repeatable_read_read_only", createdAt: "2026-12-28T00:00:00.000Z",
    snapshot: {
      version: 1, snapshotId: "pg-file-snapshot-0002", sourceSchema: "balabase",
      consistency: "repeatable_read_read_only", createdAt: "2026-12-28T00:00:00.000Z", tables
    }
  };
  invalid.bytes = Buffer.from(JSON.stringify(invalid.snapshot));
  invalid.sha256 = createHash("sha256").update(invalid.bytes).digest("hex");
  invalid.sizeBytes = invalid.bytes.length;
  assert.throws(() => validatePostgresPlatformSnapshot(invalid), /watermark/i);
});

test("platform snapshot validator rejects missing and unexpected row fields", () => {
  const makeResult = () => {
    const snapshot = {
      version: 1, snapshotId: "pg-contract-test-0001", sourceSchema: "balabase",
      consistency: "repeatable_read_read_only", createdAt: "2026-12-29T00:00:00.000Z",
      tables: Object.entries(REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES).map(([name, columns]) => ({
        name, columns: [...columns],
        rows: name === "balabase_recovery_watermark"
          ? [{ singleton_id: 1, committed_sequence: "0", last_transaction_id: null, committed_at: null }]
          : []
      }))
    };
    const bytes = Buffer.from(JSON.stringify(snapshot));
    return {
      success: true, snapshotId: snapshot.snapshotId, sourceSchema: snapshot.sourceSchema,
      consistency: snapshot.consistency, createdAt: snapshot.createdAt, snapshot, bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length
    };
  };
  const missing = makeResult();
  missing.snapshot.tables.find(table => table.name === "users").rows.push({ id: "u1" });
  missing.bytes = Buffer.from(JSON.stringify(missing.snapshot));
  missing.sha256 = createHash("sha256").update(missing.bytes).digest("hex");
  missing.sizeBytes = missing.bytes.length;
  assert.throws(() => validatePostgresPlatformSnapshot(missing), /row columns are incomplete/i);

  const extra = makeResult();
  extra.snapshot.tables.find(table => table.name === "users").rows.push({
    id: "u1", email: "a@example.invalid", normalized_email: "a@example.invalid",
    password_hash: "hash", status: "active", email_verified_at: null,
    created_at: "2026-12-29T00:00:00.000Z", updated_at: "2026-12-29T00:00:00.000Z",
    unexpected: true
  });
  extra.bytes = Buffer.from(JSON.stringify(extra.snapshot));
  extra.sha256 = createHash("sha256").update(extra.bytes).digest("hex");
  extra.sizeBytes = extra.bytes.length;
  assert.throws(() => validatePostgresPlatformSnapshot(extra), /row columns are incomplete/i);
});
