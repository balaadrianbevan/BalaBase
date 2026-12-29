/*
 * BALABASE POSTGRESQL COMMITTED-WRITE LEDGER
 * Records an ordered durable event in the same transaction as platform data.
 * Event timestamps are transaction-record timestamps, not database commit-time
 * timestamps; callers must not describe them as an exact physical commit time.
 * FOR THE GLORY OF YAHUAH
 */
import { randomUUID } from "node:crypto";

function validatePool(pool) {
  if (!pool || typeof pool.query !== "function" ||
      typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool with query() and connect() is required.");
  }
}

function schemaSql(value = "balabase") {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]{0,62}$/.test(value)) {
    throw new TypeError("Invalid PostgreSQL schema name.");
  }
  return '"' + value + '"';
}

export async function ensurePostgresCommitLedger({ pool, schemaName = "balabase" } = {}) {
  validatePool(pool);
  const schema = schemaSql(schemaName);
  await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${schema}."balabase_recovery_watermark" (
      singleton_id SMALLINT PRIMARY KEY CHECK (singleton_id = 1),
      committed_sequence BIGINT NOT NULL CHECK (committed_sequence >= 0),
      last_transaction_id TEXT,
      committed_at TIMESTAMPTZ
    )
  `);
  await pool.query(`
    INSERT INTO ${schema}."balabase_recovery_watermark"
      (singleton_id, committed_sequence, last_transaction_id, committed_at)
    VALUES (1, 0, NULL, NULL)
    ON CONFLICT (singleton_id) DO NOTHING
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${schema}."balabase_recovery_write_history_state" (
      singleton_id SMALLINT PRIMARY KEY CHECK (singleton_id = 1),
      complete_from_sequence BIGINT NOT NULL CHECK (complete_from_sequence >= 0),
      history_version SMALLINT NOT NULL CHECK (history_version = 1)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${schema}."balabase_recovery_write_events" (
      committed_sequence BIGINT PRIMARY KEY CHECK (committed_sequence > 0),
      transaction_id TEXT NOT NULL UNIQUE,
      committed_at TIMESTAMPTZ NOT NULL
    )
  `);
  // Existing installations begin a new provably complete history at their
  // current sequence. Older writes are never fabricated or called complete.
  await pool.query(`
    INSERT INTO ${schema}."balabase_recovery_write_history_state"
      (singleton_id, complete_from_sequence, history_version)
    SELECT 1, committed_sequence, 1
    FROM ${schema}."balabase_recovery_watermark"
    WHERE singleton_id = 1
    ON CONFLICT (singleton_id) DO NOTHING
  `);
}

export async function readPostgresFirstCommittedWriteAfter({
  pool, schemaName = "balabase", sequence
} = {}) {
  validatePool(pool);
  const schema = schemaSql(schemaName);
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw new TypeError("A non-negative backup watermark sequence is required.");
  }
  await ensurePostgresCommitLedger({ pool, schemaName });
  const client = await pool.connect();
  let began = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    began = true;
    const [watermarkResult, stateResult] = await Promise.all([
      client.query(`SELECT committed_sequence, last_transaction_id, committed_at
        FROM ${schema}."balabase_recovery_watermark" WHERE singleton_id=1`),
      client.query(`SELECT complete_from_sequence, history_version
        FROM ${schema}."balabase_recovery_write_history_state" WHERE singleton_id=1`)
    ]);
    const watermark = watermarkResult.rows[0];
    const state = stateResult.rows[0];
    const liveSequence = Number(watermark?.committed_sequence);
    const completeFrom = Number(state?.complete_from_sequence);
    if (!watermark || !state || !Number.isSafeInteger(liveSequence) ||
        liveSequence < 0 || !Number.isSafeInteger(completeFrom) ||
        completeFrom < 0 || completeFrom > liveSequence ||
        Number(state.history_version) !== 1) {
      throw new Error("PostgreSQL committed-write history metadata is invalid.");
    }
    if (sequence > liveSequence) {
      throw new RangeError("Backup watermark is ahead of the live PostgreSQL database.");
    }
    if (sequence < completeFrom) {
      await client.query("COMMIT");
      began = false;
      return Object.freeze({
        complete: false, reason: "backup_predates_complete_write_history",
        liveSequence, historyCompleteFromSequence: completeFrom,
        firstWrite: null, eventCount: null
      });
    }
    const coverageResult = await client.query(`
      SELECT COUNT(*)::bigint AS event_count,
             MIN(committed_sequence)::bigint AS first_sequence,
             MAX(committed_sequence)::bigint AS last_sequence
      FROM ${schema}."balabase_recovery_write_events"
      WHERE committed_sequence > $1
    `, [sequence]);
    const coverage = coverageResult.rows[0];
    const expected = liveSequence - sequence;
    const eventCount = Number(coverage.event_count);
    const contiguous = eventCount === expected &&
      (expected === 0 ||
       (Number(coverage.first_sequence) === sequence + 1 &&
        Number(coverage.last_sequence) === liveSequence));
    let firstWrite = null;
    if (contiguous && expected > 0) {
      const firstResult = await client.query(`
        SELECT committed_sequence, transaction_id, committed_at
        FROM ${schema}."balabase_recovery_write_events"
        WHERE committed_sequence = $1
      `, [sequence + 1]);
      const first = firstResult.rows[0];
      if (!first || typeof first.transaction_id !== "string" ||
          !Number.isFinite(Date.parse(first.committed_at))) {
        throw new Error("First unbacked PostgreSQL committed-write event is invalid.");
      }
      firstWrite = Object.freeze({
        sequence: Number(first.committed_sequence),
        transactionId: first.transaction_id,
        committedAt: new Date(first.committed_at).toISOString()
      });
    }
    await client.query("COMMIT");
    began = false;
    return Object.freeze({
      complete: contiguous,
      reason: contiguous ? null : "write_history_has_a_sequence_gap",
      liveSequence,
      historyCompleteFromSequence: completeFrom,
      firstWrite,
      eventCount
    });
  } catch (error) {
    if (began) {
      try { await client.query("ROLLBACK"); }
      catch (rollbackError) {
        throw new AggregateError([error, rollbackError],
          "PostgreSQL history read and rollback both failed.");
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function runPostgresWriteTransaction({
  pool, schemaName = "balabase", callback
} = {}) {
  validatePool(pool);
  if (typeof callback !== "function") {
    throw new TypeError("A PostgreSQL write callback is required.");
  }
  const schema = schemaSql(schemaName);
  await ensurePostgresCommitLedger({ pool, schemaName });
  const client = await pool.connect();
  const transactionId = randomUUID();
  let began = false;
  let failure = null;

  try {
    await client.query("BEGIN");
    began = true;
    const result = await callback(client, transactionId);
    const watermark = await client.query(`
      UPDATE ${schema}."balabase_recovery_watermark"
      SET committed_sequence = committed_sequence + 1,
          last_transaction_id = $1,
          committed_at = clock_timestamp()
      WHERE singleton_id = 1
      RETURNING committed_sequence, committed_at
    `, [transactionId]);

    const event = watermark.rows?.[0];
    if (watermark.rowCount !== 1 || !event ||
        !Number.isSafeInteger(Number(event.committed_sequence)) ||
        Number(event.committed_sequence) < 1 ||
        !Number.isFinite(Date.parse(event.committed_at))) {
      const error = new Error("The platform committed-write watermark could not be advanced with a valid event.");
      error.code = "COMMITTED_WRITE_WATERMARK_FAILED";
      throw error;
    }
    await client.query(`
      INSERT INTO ${schema}."balabase_recovery_write_events"
        (committed_sequence, transaction_id, committed_at)
      VALUES ($1, $2, $3)
    `, [event.committed_sequence, transactionId, event.committed_at]);

    await client.query("COMMIT");
    began = false;
    return result;
  } catch (error) {
    failure = error;
    if (began) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        failure = new AggregateError(
          [error, rollbackError],
          "Platform write transaction and rollback both failed."
        );
      }
    }
  } finally {
    client.release();
  }

  throw failure;
}
