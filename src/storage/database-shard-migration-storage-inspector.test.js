
/*
 * BALABASE DATABASE SHARD MIGRATION STORAGE INSPECTOR TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  DatabaseShardMigrationStorageInspector,
  DatabaseShardMigrationStorageInspectorError
} from "./database-shard-migration-storage-inspector.js";

function createDatabase() {
  const database = new DatabaseSync(":memory:");

  database.exec(`
    CREATE TABLE database_collections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      fields_json TEXT,
      schema_version INTEGER,
      database_version INTEGER,
      created_at TEXT,
      updated_at TEXT
    );

    CREATE TABLE database_records (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      data_json TEXT,
      created_at TEXT,
      updated_at TEXT
    );
  `);

  return database;
}

function insertCollection(database, values = {}) {
  database.prepare(`
    INSERT INTO database_collections (
      id, user_id, project_id, name, description,
      fields_json, schema_version, database_version,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    values.id ?? "collection-1",
    values.userId ?? "user-1",
    values.projectId ?? "project-1",
    values.name ?? "customers",
    values.description ?? "",
    values.fieldsJson ?? "{}",
    values.schemaVersion ?? 1,
    values.databaseVersion ?? 1,
    values.createdAt ?? "2026-12-17T00:00:00.000Z",
    values.updatedAt ?? "2026-12-17T00:00:00.000Z"
  );
}

function insertRecord(database, values = {}) {
  database.prepare(`
    INSERT INTO database_records (
      id, collection_id, user_id, project_id,
      data_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    values.id ?? "record-1",
    values.collectionId ?? "collection-1",
    values.userId ?? "user-1",
    values.projectId ?? "project-1",
    values.dataJson ?? '{"name":"Example"}',
    values.createdAt ?? "2026-12-17T00:00:00.000Z",
    values.updatedAt ?? "2026-12-17T00:00:00.000Z"
  );
}

function createInspector() {
  const source = createDatabase();
  const destination = createDatabase();

  const storageAdapter = {
    adapters: new Map([
      ["source", { database: source }],
      ["destination", { database: destination }]
    ])
  };

  return {
    source,
    destination,
    inspector: new DatabaseShardMigrationStorageInspector({
      storageAdapter
    })
  };
}

let passed = 0;

function test(name, callback) {
  try {
    callback();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

test("inspects an empty shard", () => {
  const { inspector } = createInspector();

  const result = inspector.inspectShard({
    shardId: "source",
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(result.available, true);
  assert.equal(result.complete, true);
  assert.equal(result.collectionCount, 0);
  assert.equal(result.recordCount, 0);
  assert.equal(result.orphanRecordCount, 0);
  assert.match(result.checksum, /^[a-f0-9]{64}$/);

  inspector.close();
});

test("counts collections and records", () => {
  const { source, inspector } = createInspector();

  insertCollection(source);
  insertRecord(source);

  const result = inspector.inspectShard({
    shardId: "source",
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(result.collectionCount, 1);
  assert.equal(result.recordCount, 1);
  assert.equal(result.orphanRecordCount, 0);

  inspector.close();
});

test("isolates records by user and project", () => {
  const { source, inspector } = createInspector();

  insertCollection(source);
  insertCollection(source, {
    id: "other-collection",
    userId: "user-2"
  });

  insertRecord(source);
  insertRecord(source, {
    id: "other-record",
    collectionId: "other-collection",
    userId: "user-2"
  });

  const result = inspector.inspectShard({
    shardId: "source",
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(result.collectionCount, 1);
  assert.equal(result.recordCount, 1);

  inspector.close();
});

test("compares source and destination snapshots", () => {
  const { source, destination, inspector } = createInspector();

  insertCollection(source);
  insertRecord(source);

  insertCollection(destination);
  insertRecord(destination);

  const result = inspector.inspectMigration({
    sourceShardId: "source",
    destinationShardId: "destination",
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(result.source.checksum, result.destination.checksum);
  assert.equal(result.source.recordCount, 1);
  assert.equal(result.destination.recordCount, 1);
  assert.equal(result.crossShardAtomicSnapshot, false);
  assert.equal(result.automaticRecoveryAuthorized, false);

  inspector.close();
});

test("reports an unavailable shard", () => {
  const { inspector } = createInspector();

  const result = inspector.inspectShard({
    shardId: "missing",
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(result.available, false);
  assert.equal(result.complete, false);
  assert.equal(result.checksum, null);

  inspector.close();
});

test("rejects inspection during an active transaction", () => {
  const { source, inspector } = createInspector();

  source.exec("BEGIN");

  assert.throws(
    () => inspector.inspectShard({
      shardId: "source",
      userId: "user-1",
      projectId: "project-1"
    }),
    error =>
      error instanceof DatabaseShardMigrationStorageInspectorError &&
      error.code === "ACTIVE_TRANSACTION"
  );

  source.exec("ROLLBACK");
  inspector.close();
});

test("detects orphan records", () => {
  const { source, inspector } = createInspector();

  insertRecord(source, {
    collectionId: "missing-collection"
  });

  const result = inspector.inspectShard({
    shardId: "source",
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(result.orphanRecordCount, 1);

  inspector.close();
});

console.log(`\n${passed} storage inspector tests passed.`);
