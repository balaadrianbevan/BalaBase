import test from "node:test";
import assert from "node:assert/strict";
import {
  ensurePostgresCommitLedger,
  readPostgresFirstCommittedWriteAfter,
  runPostgresWriteTransaction
} from "./postgres-commit-ledger.js";

function fakePool({ watermarkRowCount = 1, failEventInsert = false } = {}) {
  const poolCalls = [];
  const clientCalls = [];
  let released = 0;
  const client = {
    async query(sql) {
      clientCalls.push(sql);
      if (sql.includes("UPDATE") && sql.includes("balabase_recovery_watermark")) {
        return {
          rows: [{ committed_sequence: 1, committed_at: "2026-12-29T00:00:00.000Z" }],
          rowCount: watermarkRowCount
        };
      }
      if (sql.includes("INSERT INTO") && sql.includes("balabase_recovery_write_events") && failEventInsert) {
        throw new Error("event insert failed");
      }
      return { rows: [], rowCount: 1 };
    },
    release() { released += 1; }
  };
  const pool = {
    async query(sql) {
      poolCalls.push(sql);
      return { rows: [], rowCount: 1 };
    },
    async connect() { return client; }
  };
  return { pool, poolCalls, clientCalls, get released() { return released; } };
}

test("commit ledger initializes its schema and singleton row idempotently", async () => {
  const fake = fakePool();
  await ensurePostgresCommitLedger({ pool: fake.pool, schemaName: "tenant_a" });
  assert.equal(fake.poolCalls.length, 6);
  assert.ok(fake.poolCalls[0].includes('CREATE SCHEMA IF NOT EXISTS "tenant_a"'));
  assert.ok(fake.poolCalls[1].includes('"balabase_recovery_watermark"'));
  assert.ok(fake.poolCalls[2].includes("ON CONFLICT (singleton_id) DO NOTHING"));
  assert.ok(fake.poolCalls[3].includes("balabase_recovery_write_history_state"));
  assert.ok(fake.poolCalls[4].includes("balabase_recovery_write_events"));
  assert.ok(fake.poolCalls[5].includes("ON CONFLICT (singleton_id) DO NOTHING"));
});

test("write transaction commits the data callback and watermark on one client", async () => {
  const fake = fakePool();
  let receivedTransactionId;
  const result = await runPostgresWriteTransaction({
    pool: fake.pool,
    schemaName: "tenant_a",
    callback: async (client, transactionId) => {
      receivedTransactionId = transactionId;
      await client.query("INSERT INTO tenant_a.records(id) VALUES ('r1')");
      return "saved";
    }
  });
  assert.equal(result, "saved");
  assert.match(receivedTransactionId, /^[0-9a-f-]{36}$/i);
  assert.equal(fake.clientCalls[0], "BEGIN");
  assert.ok(fake.clientCalls[1].includes("INSERT INTO tenant_a.records"));
  assert.ok(fake.clientCalls[2].includes("UPDATE") &&
    fake.clientCalls[2].includes("balabase_recovery_watermark"));
  assert.ok(fake.clientCalls[3].includes("INSERT INTO") &&
    fake.clientCalls[3].includes("balabase_recovery_write_events"));
  assert.equal(fake.clientCalls[4], "COMMIT");
  assert.equal(fake.released, 1);
});

test("failed data callback rolls back without advancing the watermark", async () => {
  const fake = fakePool();
  await assert.rejects(
    () => runPostgresWriteTransaction({
      pool: fake.pool,
      callback: async client => {
        await client.query("INSERT INTO records(id) VALUES ('r1')");
        throw new Error("intentional rollback");
      }
    }),
    /intentional rollback/
  );
  assert.equal(fake.clientCalls.some(sql =>
    sql.includes("UPDATE") && sql.includes("balabase_recovery_watermark")), false);
  assert.equal(fake.clientCalls.at(-1), "ROLLBACK");
  assert.equal(fake.released, 1);
});

test("missing watermark row aborts and rolls back the application write", async () => {
  const fake = fakePool({ watermarkRowCount: 0 });
  await assert.rejects(
    () => runPostgresWriteTransaction({
      pool: fake.pool,
      callback: client => client.query("INSERT INTO records(id) VALUES ('r1')")
    }),
    error => error.code === "COMMITTED_WRITE_WATERMARK_FAILED"
  );
  assert.equal(fake.clientCalls.at(-1), "ROLLBACK");
  assert.equal(fake.clientCalls.includes("COMMIT"), false);
  assert.equal(fake.released, 1);
});

test("invalid schema identifiers are rejected before any SQL is sent", async () => {
  const fake = fakePool();
  await assert.rejects(
    () => ensurePostgresCommitLedger({ pool: fake.pool, schemaName: 'bad"; DROP SCHEMA public;--' }),
    /Invalid PostgreSQL schema name/
  );
  assert.equal(fake.poolCalls.length, 0);
});


test("event-history failure rolls back the application write and watermark together", async () => {
  const fake = fakePool({ failEventInsert: true });
  await assert.rejects(
    () => runPostgresWriteTransaction({
      pool: fake.pool,
      callback: client => client.query("INSERT INTO records(id) VALUES ('r2')")
    }),
    /event insert failed/
  );
  assert.ok(fake.clientCalls.some(sql =>
    sql.includes("UPDATE") && sql.includes("balabase_recovery_watermark")));
  assert.ok(fake.clientCalls.some(sql =>
    sql.includes("INSERT INTO") && sql.includes("balabase_recovery_write_events")));
  assert.equal(fake.clientCalls.at(-1), "ROLLBACK");
  assert.equal(fake.clientCalls.includes("COMMIT"), false);
  assert.equal(fake.released, 1);
});


function historyPool({ sequence = 3, baseline = 0, eventCount = 2 } = {}) {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("SELECT committed_sequence, last_transaction_id, committed_at")) {
        return { rows: [{ committed_sequence: sequence,
          last_transaction_id: "tx-" + sequence,
          committed_at: "2026-12-29T00:00:03.000Z" }] };
      }
      if (sql.includes("SELECT complete_from_sequence, history_version")) {
        return { rows: [{ complete_from_sequence: baseline, history_version: 1 }] };
      }
      if (sql.includes("COUNT(*)::bigint AS event_count")) {
        return { rows: [{ event_count: String(eventCount),
          first_sequence: eventCount === 0 ? null : "2",
          last_sequence: eventCount === 0 ? null : String(sequence) }] };
      }
      if (sql.includes("SELECT committed_sequence, transaction_id, committed_at")) {
        return { rows: [{ committed_sequence: 2, transaction_id: "tx-2",
          committed_at: new Date("2026-12-29T00:00:02.000Z") }] };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  const pool = {
    async query() { return { rows: [], rowCount: 1 }; },
    async connect() { return client; }
  };
  return { pool, calls };
}

test("reads the first contiguous PostgreSQL committed-write event after a backup", async () => {
  const fake = historyPool({ sequence: 3, baseline: 0, eventCount: 2 });
  const result = await readPostgresFirstCommittedWriteAfter({
    pool: fake.pool, schemaName: "tenant_a", sequence: 1
  });
  assert.equal(result.complete, true);
  assert.equal(result.liveSequence, 3);
  assert.equal(result.eventCount, 2);
  assert.equal(result.firstWrite.sequence, 2);
  assert.equal(result.firstWrite.transactionId, "tx-2");
  assert.equal(result.firstWrite.committedAt, "2026-12-29T00:00:02.000Z");
  assert.ok(fake.calls.some(call => call.sql === "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"));
  assert.equal(fake.calls.at(-1).sql, "COMMIT");
});

test("fails closed when PostgreSQL write history has a sequence gap", async () => {
  const fake = historyPool({ sequence: 3, baseline: 0, eventCount: 1 });
  const result = await readPostgresFirstCommittedWriteAfter({
    pool: fake.pool, schemaName: "tenant_a", sequence: 1
  });
  assert.equal(result.complete, false);
  assert.equal(result.reason, "write_history_has_a_sequence_gap");
  assert.equal(result.firstWrite, null);
});

test("marks backups before the PostgreSQL history baseline as incomplete", async () => {
  const fake = historyPool({ sequence: 5, baseline: 4, eventCount: 1 });
  const result = await readPostgresFirstCommittedWriteAfter({
    pool: fake.pool, schemaName: "tenant_a", sequence: 3
  });
  assert.equal(result.complete, false);
  assert.equal(result.reason, "backup_predates_complete_write_history");
  assert.equal(result.historyCompleteFromSequence, 4);
  assert.equal(result.firstWrite, null);
});
