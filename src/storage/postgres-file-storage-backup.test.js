import test from "node:test";
import assert from "node:assert/strict";
import { PostgresFileStorageBackupService, validatePostgresFileStorageSnapshot } from "./postgres-file-storage-backup.js";
import { POSTGRES_PLATFORM_SNAPSHOT_TABLES } from "./postgres-platform-snapshot-contract.js";

function createPool({ failOnSelect = false, failRollback = false } = {}) {
  const poolQueries = [];
  const clientQueries = [];
  let releaseCount = 0;
  let releaseError = null;
  const client = {
    async query(sql) {
      clientQueries.push(sql);
      if (failOnSelect && sql.startsWith("SELECT")) throw new Error("snapshot read failed");
      if (sql === "ROLLBACK" && failRollback) throw new Error("rollback failed");
      if (sql.startsWith("SELECT") && sql.includes("balabase_recovery_watermark")) return { rows: [{ singleton_id: 1, committed_sequence: "0", last_transaction_id: null, committed_at: null }] };
      if (sql.startsWith("SELECT")) return { rows: [] };
      return { rows: [], rowCount: 1 };
    },
    release(error) { releaseCount += 1; releaseError = error ?? null; }
  };
  const pool = {
    async query(sql) { poolQueries.push(sql); return { rows: [], rowCount: 1 }; },
    async connect() { return client; },
    async end() {}
  };
  return {
    pool, poolQueries, clientQueries,
    get releaseCount() { return releaseCount; },
    get releaseError() { return releaseError; }
  };
}

test("platform identity, project, file metadata and quota backup reads every table in one read-only repeatable-read transaction", async () => {
  const fake = createPool();
  const service = new PostgresFileStorageBackupService({ pool: fake.pool });
  const snapshot = await service.createSnapshot();
  assert.equal(snapshot.success, true);
  assert.equal(snapshot.consistency, "repeatable_read_read_only");
  assert.equal(snapshot.snapshot.consistency, "repeatable_read_read_only");
  assert.equal(snapshot.snapshot.tables.length, 16);
  assert.deepEqual(snapshot.snapshot.tables.map(table => table.name), [
    "database_collections", "database_records", "users", "sessions", "projects", "project_members",
    "stored_files", "project_file_quotas", "project_file_usage", "owner_file_quotas",
    "file_upload_reservations", "file_upload_reservation_outcomes", "file_operation_outbox",
    "file_quota_releases", "database_shard_migration_recovery_audit", "balabase_recovery_watermark"
  ]);
  assert.equal(fake.clientQueries[0], "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  assert.equal(fake.clientQueries.filter(sql => sql.startsWith("SELECT")).length, 16);
  assert.equal(fake.clientQueries.at(-1), "COMMIT");
  assert.equal(fake.releaseCount, 1);
  assert.equal(fake.poolQueries.some(sql => sql.startsWith("SELECT")), false,
    "table reads must not escape onto independent pool connections");
});

test("failed snapshot read rolls back and releases its checked-out client", async () => {
  const fake = createPool({ failOnSelect: true });
  const service = new PostgresFileStorageBackupService({ pool: fake.pool });
  await assert.rejects(() => service.createSnapshot(), /snapshot read failed/);
  assert.equal(fake.clientQueries.at(-1), "ROLLBACK");
  assert.equal(fake.clientQueries.includes("COMMIT"), false);
  assert.equal(fake.releaseCount, 1);
});

test("rollback failure is surfaced as an aggregate error and passed to pool release", async () => {
  const fake = createPool({ failOnSelect: true, failRollback: true });
  const service = new PostgresFileStorageBackupService({ pool: fake.pool });
  await assert.rejects(() => service.createSnapshot(), error =>
    error instanceof AggregateError && error.errors.length === 2);
  assert.equal(fake.releaseCount, 1);
  assert.match(fake.releaseError.message, /rollback failed/);
});

test("restore snapshot validator rejects missing row columns before any database writes", () => {
  const snapshot = {
    version: 1, snapshotId: "snapshot-contract-test-0002", sourceSchema: "balabase",
    consistency: "repeatable_read_read_only", createdAt: "2026-12-29T00:00:00.000Z",
    tables: Object.entries(POSTGRES_PLATFORM_SNAPSHOT_TABLES).map(([name, columns]) => ({
      name, columns: [...columns],
      rows: name === "balabase_recovery_watermark"
        ? [{ singleton_id: 1, committed_sequence: "0", last_transaction_id: null, committed_at: null }]
        : []
    }))
  };
  snapshot.tables.find(table => table.name === "users").rows.push({ id: "u1" });
  const { createHash } = await import("node:crypto");
  const bytes = Buffer.from(JSON.stringify(snapshot));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  assert.throws(() => validatePostgresFileStorageSnapshot(snapshot, sha256), /row columns are incomplete/i);
});

test("restore snapshot validator rejects a non-repeatable-read snapshot", () => {
  const snapshot = {
    version: 1, snapshotId: "snapshot-contract-test-0003", sourceSchema: "balabase",
    consistency: "best_effort", createdAt: "2026-12-29T00:00:00.000Z",
    tables: Object.entries(POSTGRES_PLATFORM_SNAPSHOT_TABLES).map(([name, columns]) => ({
      name, columns: [...columns],
      rows: name === "balabase_recovery_watermark"
        ? [{ singleton_id: 1, committed_sequence: "0", last_transaction_id: null, committed_at: null }]
        : []
    }))
  };
  const { createHash } = await import("node:crypto");
  const sha256 = createHash("sha256").update(Buffer.from(JSON.stringify(snapshot))).digest("hex");
  assert.throws(() => validatePostgresFileStorageSnapshot(snapshot, sha256), /metadata is invalid/i);
});
