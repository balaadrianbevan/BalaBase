import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";

const connectionString = process.env.BALABASE_TEST_POSTGRES_URL;
const enabled = process.env.CI === "true" &&
  process.env.BALABASE_RUN_POSTGRES_INTEGRATION === "true" &&
  typeof connectionString === "string" && connectionString.length > 0;

test("file-storage migration is dry-run first, applies atomically, verifies rows and remains restartable",
  { skip: enabled ? false : "Disposable CI PostgreSQL service is not enabled." }, async t => {
    const parsed = new URL(connectionString);
    if (decodeURIComponent(parsed.pathname) !== "/balabase_test" ||
        !["postgres", "localhost", "127.0.0.1"].includes(parsed.hostname)) {
      throw new Error("Only the disposable local balabase_test database is permitted.");
    }

    const root = mkdtempSync(join(tmpdir(), "balabase-file-migration-"));
    const storagePath = join(root, "objects");
    mkdirSync(storagePath);
    const metadataPath = join(root, "files.sqlite");
    const quotaPath = join(root, "quotas.sqlite");
    const schemaName = "bb_file_migrate_" + randomUUID().replaceAll("-", "");
    const fileId = "file-fixture-1";
    const storedName = randomUUID() + ".bin";
    const now = new Date().toISOString();
    const objectBytes = Buffer.from("hello");
    writeFileSync(join(storagePath, storedName), objectBytes);

    const metadata = new DatabaseSync(metadataPath);
    metadata.exec(`CREATE TABLE stored_files(
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
      original_name TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE,
      content_type TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL
    )`);
    metadata.prepare("INSERT INTO stored_files VALUES(?,?,?,?,?,?,?,?)")
      .run(fileId, "owner-1", "project-1", "fixture.txt", storedName,
        "text/plain", objectBytes.length, now);
    metadata.close();

    const quota = new DatabaseSync(quotaPath);
    quota.exec(`CREATE TABLE project_file_quotas(
      owner_id TEXT NOT NULL, project_id TEXT NOT NULL, max_bytes INTEGER NOT NULL,
      max_files INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(owner_id,project_id)
    );
    CREATE TABLE project_file_usage(
      owner_id TEXT NOT NULL, project_id TEXT NOT NULL, used_bytes INTEGER NOT NULL,
      used_files INTEGER NOT NULL, reserved_bytes INTEGER NOT NULL,
      reserved_files INTEGER NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(owner_id,project_id)
    );
    CREATE TABLE owner_file_quotas(
      owner_id TEXT PRIMARY KEY, max_bytes INTEGER NOT NULL,
      max_files INTEGER NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE file_upload_reservations(
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
      size INTEGER NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
    )`);
    quota.prepare("INSERT INTO project_file_quotas VALUES(?,?,?,?,?)")
      .run("owner-1", "project-1", 1000, 10, now);
    quota.prepare("INSERT INTO project_file_usage VALUES(?,?,?,?,?,?,?)")
      .run("owner-1", "project-1", objectBytes.length, 1, 0, 0, now);
    quota.prepare("INSERT INTO owner_file_quotas VALUES(?,?,?,?)")
      .run("owner-1", 5000, 50, now);
    quota.close();

    const pool = await import("pg").then(({ Pool }) =>
      new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5000 }));
    t.after(async () => {
      try { await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`); }
      finally { await pool.end(); rmSync(root, { recursive: true, force: true }); }
    });

    const script = resolve("scripts/migrate-file-storage-to-postgres.js");
    const runMigration = apply => {
      const result = spawnSync(process.execPath,
        apply ? [script, "--apply"] : [script],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            BALABASE_POSTGRES_URL: connectionString,
            BALABASE_POSTGRES_SCHEMA: schemaName,
            BALABASE_FILES_DATABASE_PATH: metadataPath,
            BALABASE_FILE_QUOTAS_DATABASE_PATH: quotaPath,
            BALABASE_FILES_STORAGE_PATH: storagePath,
            BALABASE_MIGRATION_WRITES_PAUSED: "true"
          },
          timeout: 30000
        });
      if (result.error) throw result.error;
      return result;
    };

    const dry = runMigration(false);
    assert.equal(dry.status, 0, dry.stderr || dry.stdout);
    assert.match(dry.stdout, /"mode": "dry-run"/);
    assert.equal((await pool.query(`SELECT COUNT(*) AS n FROM "${schemaName}"."stored_files"`)).rows[0].n, "0");

    const applied = runMigration(true);
    assert.equal(applied.status, 0, applied.stderr || applied.stdout);
    assert.match(applied.stdout, /"verified": true/);
    assert.match(applied.stdout, /"applied": true/);

    const repeated = runMigration(true);
    assert.equal(repeated.status, 0, repeated.stderr || repeated.stdout);

    for (const [table, expected] of [
      ["stored_files", 1], ["project_file_quotas", 1],
      ["project_file_usage", 1], ["owner_file_quotas", 1],
      ["file_upload_reservations", 0]
    ]) {
      const row = (await pool.query(
        `SELECT COUNT(*) AS n FROM "${schemaName}"."${table}"`)).rows[0];
      assert.equal(Number(row.n), expected, table + " row count");
    }

    const target = (await pool.query(
      `SELECT id,owner_id,project_id,size FROM "${schemaName}"."stored_files" WHERE id=$1`,
      [fileId])).rows[0];
    assert.deepEqual(
      { id: target.id, owner_id: target.owner_id, project_id: target.project_id, size: Number(target.size) },
      { id: fileId, owner_id: "owner-1", project_id: "project-1", size: objectBytes.length }
    );

    // A conflicting pre-existing target row must fail closed without partial writes.
    await pool.query(
      `UPDATE "${schemaName}"."stored_files" SET original_name='conflicting.txt' WHERE id=$1`,
      [fileId]);
    const conflict = runMigration(true);
    assert.notEqual(conflict.status, 0, "conflicting target metadata must be rejected");
    assert.match(conflict.stderr + conflict.stdout, /Stored file metadata conflict/);

    const source = new DatabaseSync(metadataPath, { readOnly: true });
    try {
      assert.equal(source.prepare("SELECT COUNT(*) AS n FROM stored_files").get().n, 1);
    } finally { source.close(); }
    assert.equal(existsSync(join(storagePath, storedName)), true);
  });
function requireFileExists(path) {
  try { return Boolean((awaitableStat(path))); } catch { return false; }
}
function awaitableStat(path) {
  // Synchronous existence check keeps this fixture independent of async teardown.
  return (await import("node:fs")).existsSync(path);
}
