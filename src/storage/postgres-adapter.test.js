/*
 * BALABASE POSTGRESQL STORAGE ADAPTER TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  PostgresStorageAdapter,
  PostgresStorageAdapterError
} from "./postgres-adapter.js";

function createFakePool() {
  const poolCalls = [];
  const clientCalls = [];
  let ended = false;
  let watermarkSequence = 0;

  function resultFor(sql) {
    if (sql.includes("SHOW fsync")) {
      return { rows: [{ fsync: "on" }], rowCount: 1 };
    }

    if (sql.includes("SHOW synchronous_commit")) {
      return { rows: [{ synchronous_commit: "on" }], rowCount: 1 };
    }

    if (sql.includes("SELECT 1 AS connected")) {
      return { rows: [{ connected: 1 }], rowCount: 1 };
    }
    if (sql.includes("UPDATE") && sql.includes("balabase_recovery_watermark")) {
      watermarkSequence++;
      return { rows: [{ committed_sequence: String(watermarkSequence) }], rowCount: 1 };
    }
    if (sql.includes("SELECT committed_sequence") && sql.includes("balabase_recovery_watermark")) {
      return { rows: [{ committed_sequence: String(watermarkSequence), last_transaction_id: null, committed_at: null }], rowCount: 1 };
    }

    if (sql.includes("INSERT INTO") && sql.includes("database_collections")) {
      return {
        rows: [{
          id: "collection-1",
          user_id: "user-1",
          project_id: "project-1",
          name: "customers",
          description: "",
          fields_json: [{ name: "name", type: "text" }],
          schema_version: 1,
          database_version: "1.0.0",
          created_at: new Date("2026-01-01T00:00:00.000Z"),
          updated_at: new Date("2026-01-01T00:00:00.000Z")
        }],
        rowCount: 1
      };
    }

    return { rows: [], rowCount: 0 };
  }

  const pool = {
    async query(sql, values = []) {
      poolCalls.push({ sql, values });
      return resultFor(sql);
    },

    async connect() {
      return {
        async query(sql, values = []) {
          clientCalls.push({ sql, values });
          return resultFor(sql);
        },
        release(error) {
          clientCalls.push({ sql: "RELEASE", values: [], errorCode: error?.code || null });
        }
      };
    },

    async end() {
      ended = true;
    }
  };

  return {
    pool,
    poolCalls,
    clientCalls,
    isEnded: () => ended
  };
}

test("1. requires a compatible PostgreSQL pool", () => {
  assert.throws(
    () => new PostgresStorageAdapter(),
    TypeError
  );
});

test("2. rejects unsafe schema names", () => {
  const fake = createFakePool();
  assert.throws(
    () => new PostgresStorageAdapter({
      pool: fake.pool,
      schemaName: 'public"; DROP SCHEMA public; --'
    }),
    TypeError
  );
});

test("3. initializes an isolated schema and reports database durability settings", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  const status = await adapter.checkConnection();

  assert.equal(status.connected, true);
  assert.equal(status.transactionReady, true);
  assert.equal(status.durabilityReady, false);
  assert.equal(status.durabilitySettingsReady, true);
  assert.ok(fake.poolCalls.some(call =>
    call.sql.includes("LOWER(name)")
  ));

  await adapter.close();
});

test("4. retries schema initialization after a transient failure", async () => {
  const fake = createFakePool();
  const originalQuery = fake.pool.query.bind(fake.pool);
  let failOnce = true;

  fake.pool.query = async (sql, values = []) => {
    if (failOnce && sql.includes("CREATE SCHEMA")) {
      failOnce = false;
      throw new Error("temporary connection failure");
    }

    return originalQuery(sql, values);
  };

  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  const first = await adapter.checkConnection();
  assert.equal(first.connected, false);

  const second = await adapter.checkConnection();
  assert.equal(second.connected, true);
  assert.equal(second.durabilitySettingsReady, true);

  await adapter.close();
});

test("5. creates collections with parameterized tenant-scoped SQL", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  const collection = await adapter.createCollection(
    "user-1",
    "project-1",
    {
      name: "customers",
      fields: [{ name: "name", type: "text" }]
    }
  );

  assert.equal(collection.id, "collection-1");

  const insert = fake.clientCalls.find(call =>
    call.sql.includes("INSERT INTO") && call.sql.includes("database_collections")
  );

  assert.ok(insert);
  assert.equal(insert.values[1], "user-1");
  assert.equal(insert.values[2], "project-1");
  assert.equal(insert.values[3], "customers");

  await adapter.close();
});

test("6. rejects invalid tenant identifiers", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  await assert.rejects(
    () => adapter.listCollections("../user", "project-1"),
    error => error.code === "INVALID_IDENTIFIER"
  );

  await adapter.close();
});

test("7. rejects reserved record fields", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  assert.throws(
    () => adapter.validateData({ id: "forbidden" }),
    error => error.code === "RESERVED_RECORD_FIELD"
  );

  await adapter.close();
});

test("8. executes database operations on the active transaction client", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  await adapter.runInTransaction(async context => {
    assert.ok(context.transactionId);
    await adapter.listCollections("user-1", "project-1");
  });

  assert.ok(fake.clientCalls.some(call =>
    call.sql.includes("SELECT *") &&
    call.sql.includes("database_collections")
  ));

  assert.ok(fake.clientCalls.some(call => call.sql === "BEGIN"));
  assert.ok(fake.clientCalls.some(call => call.sql === "COMMIT"));
  assert.ok(fake.clientCalls.some(call => call.sql === "RELEASE"));

  await adapter.close();
});

test("9. rolls back when a transaction callback fails", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  await assert.rejects(
    () => adapter.runInTransaction(async () => {
      throw new Error("expected failure");
    }),
    /expected failure/
  );

  assert.ok(fake.clientCalls.some(call => call.sql === "ROLLBACK"));
  assert.ok(!fake.clientCalls.some(call => call.sql === "COMMIT"));

  await adapter.close();
});

test("10. rejects unsupported transaction isolation levels", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  await assert.rejects(
    () => adapter.runInTransaction(async () => {}, {
      isolationLevel: "READ UNCOMMITTED"
    }),
    error => error.code === "INVALID_ISOLATION_LEVEL"
  );

  assert.ok(!fake.clientCalls.some(call => call.sql === "BEGIN"));

  await adapter.close();
});

test("11. reports a closed pool as unavailable", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  await adapter.close();

  const status = await adapter.checkConnection();

  assert.equal(status.connected, false);
  assert.equal(status.transactionReady, false);
  assert.equal(status.durabilityReady, false);
});

test("12. closes the pool only once", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  assert.equal(await adapter.close(), true);
  assert.equal(await adapter.close(), false);
  assert.equal(fake.isEnded(), true);
});

test("13. scopes record reads by user, project, and collection", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });

  await adapter.getRecord(
    "user-1",
    "project-1",
    "collection-1",
    "record-1"
  );

  const query = fake.poolCalls.find(call =>
    call.sql.includes("FROM") && call.sql.includes("database_records")
  );

  assert.ok(query);
  assert.deepEqual(query.values, [
    "record-1",
    "user-1",
    "project-1",
    "collection-1"
  ]);

  await adapter.close();
});

test("14. advances a committed-write watermark for a successful write", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });
  await adapter.createCollection("user-1", "project-1", { name: "watermark-fixture", fields: [] });
  const update = fake.clientCalls.find(call => call.sql.includes("UPDATE") && call.sql.includes("balabase_recovery_watermark"));
  assert.ok(update);
  assert.ok(fake.clientCalls.findIndex(call => call.sql.includes("balabase_recovery_watermark")) < fake.clientCalls.findIndex(call => call.sql === "COMMIT"));
  await adapter.close();
});

test("15. coalesces nested writes into one watermark increment", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });
  await adapter.runInTransaction(async () => {
    await adapter.createCollection("user-1", "project-1", { name: "first-write", fields: [] });
    await adapter.createCollection("user-1", "project-1", { name: "second-write", fields: [] });
  });
  assert.equal(fake.clientCalls.filter(call => call.sql.includes("UPDATE") && call.sql.includes("balabase_recovery_watermark")).length, 1);
  await adapter.close();
});

test("16. does not advance the watermark when a transaction rolls back", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });
  await assert.rejects(() => adapter.runInTransaction(async () => {
    await adapter.createCollection("user-1", "project-1", { name: "rolled-back", fields: [] });
    throw new Error("force rollback");
  }), /force rollback/);
  assert.equal(fake.clientCalls.some(call => call.sql.includes("UPDATE") && call.sql.includes("balabase_recovery_watermark")), false);
  await adapter.close();
});

test("17. exposes the current committed-write watermark", async () => {
  const fake = createFakePool();
  const adapter = new PostgresStorageAdapter({ pool: fake.pool });
  assert.deepEqual(await adapter.readCommittedWriteWatermark(), { sequence: 0, lastTransactionId: null, committedAt: null });
  await adapter.close();
});
