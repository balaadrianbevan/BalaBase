/*
 * BALABASE POSTGRESQL REAL-SERVER INTEGRATION TEST
 * Version: 1.0.0
 *
 * Runs only against the disposable balabase_test database supplied
 * by the repository's CI PostgreSQL service. It refuses arbitrary
 * database names and does not run against production credentials.
 *
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

import {
  PostgresStorageAdapter
} from "./postgres-adapter.js";

const connectionString =
  process.env.BALABASE_TEST_POSTGRES_URL;

const enabled =
  process.env.CI === "true" &&
  process.env.BALABASE_RUN_POSTGRES_INTEGRATION === "true" &&
  typeof connectionString === "string" &&
  connectionString.length > 0;

test(
  "PostgreSQL adapter passes real-server schema, tenant, CRUD, and transaction checks",
  { skip: enabled ? false : "Disposable CI PostgreSQL service is not enabled." },
  async t => {
    const parsed = new URL(connectionString);

    if (decodeURIComponent(parsed.pathname) !== "/balabase_test") {
      throw new Error(
        "PostgreSQL integration tests only permit the disposable balabase_test database."
      );
    }

    if (!["postgres", "localhost", "127.0.0.1"].includes(parsed.hostname)) {
      throw new Error(
        "PostgreSQL integration tests only permit the local CI database service."
      );
    }

    const pool = new Pool({
      connectionString,
      max: 3,
      connectionTimeoutMillis: 5000
    });

    const schemaName =
      `balabase_test_${randomUUID().replaceAll("-", "")}`;

    const adapter = new PostgresStorageAdapter({
      pool,
      schemaName
    });

    t.after(async () => {
      try {
        await pool.query(
          `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`
        );
      } finally {
        await adapter.close();
      }
    });

    const health = await adapter.checkConnection();

    assert.equal(health.connected, true);
    assert.equal(health.transactionReady, true);
    assert.equal(health.durabilityReady, false);
    assert.equal(health.durabilitySettingsReady, true);
    const watermarkBefore = await adapter.readCommittedWriteWatermark();
    assert.equal(watermarkBefore.sequence, 0);

    const collection = await adapter.createCollection(
      "tenant-a",
      "project-a",
      {
        name: "customers",
        description: "PostgreSQL integration fixture",
        fields: [{ name: "name", type: "text" }]
      }
    );

    assert.ok(collection.id);
    assert.equal(collection.name, "customers");

    const watermarkAfterCollection = await adapter.readCommittedWriteWatermark();
    assert.equal(watermarkAfterCollection.sequence, watermarkBefore.sequence + 1);
    assert.ok(watermarkAfterCollection.lastTransactionId);
    assert.ok(watermarkAfterCollection.committedAt);

    assert.equal(
      await adapter.getCollection(
        "tenant-b",
        "project-a",
        collection.id
      ),
      null
    );

    await assert.rejects(
      () => pool.query(
        `INSERT INTO "${schemaName}"."database_records" (
          id, collection_id, user_id, project_id,
          data_json, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5::jsonb, NOW(), NOW())`,
        [
          randomUUID(),
          collection.id,
          "tenant-b",
          "project-a",
          JSON.stringify({ name: "cross-tenant" })
        ]
      ),
      error => error.code === "23503"
    );

    const record = await adapter.createRecord(
      "tenant-a",
      "project-a",
      collection.id,
      { name: "Synthetic customer" }
    );

    assert.ok(record.id);
    assert.equal(record.name, "Synthetic customer");

    assert.equal(
      await adapter.getRecord(
        "tenant-b",
        "project-a",
        collection.id,
        record.id
      ),
      null
    );

    const updated = await adapter.updateRecord(
      "tenant-a",
      "project-a",
      collection.id,
      record.id,
      { name: "Updated synthetic customer" }
    );

    assert.equal(updated.name, "Updated synthetic customer");

    const records = await adapter.listRecords(
      "tenant-a",
      "project-a",
      collection.id
    );

    assert.equal(records.length, 1);
    assert.equal(records[0].id, record.id);

    const watermarkBeforeRollback = await adapter.readCommittedWriteWatermark();
    await assert.rejects(
      () => adapter.runInTransaction(async () => {
        await adapter.createCollection(
          "tenant-a",
          "project-a",
          { name: "must-rollback", fields: [] }
        );
        throw new Error("intentional rollback check");
      }),
      /intentional rollback check/
    );

    assert.equal(
      await adapter.getCollection(
        "tenant-a",
        "project-a",
        "must-not-exist"
      ),
      null
    );

    const rolledBack = await pool.query(
      `SELECT id FROM "${schemaName}"."database_collections" WHERE user_id = $1 AND project_id = $2 AND name = $3`,
      ["tenant-a", "project-a", "must-rollback"]
    );

    assert.equal(rolledBack.rowCount, 0);

    const watermarkAfterRollback = await adapter.readCommittedWriteWatermark();
    assert.equal(watermarkAfterRollback.sequence, watermarkBeforeRollback.sequence);

    assert.deepEqual(
      await adapter.deleteRecord(
        "tenant-a",
        "project-a",
        collection.id,
        record.id
      ),
      { success: true }
    );

    assert.deepEqual(
      await adapter.deleteCollection(
        "tenant-a",
        "project-a",
        collection.id
      ),
      { success: true }
    );
  }
);
