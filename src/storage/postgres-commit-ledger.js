/*
 * BALABASE POSTGRESQL COMMIT LEDGER
 * Records committed writes in the same transaction as platform data.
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
}

export async function runPostgresWriteTransaction({
  pool,
  schemaName = "balabase",
  callback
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
      RETURNING committed_sequence
    `, [transactionId]);

    if (watermark.rowCount !== 1) {
      const error = new Error("The platform committed-write watermark could not be advanced.");
      error.code = "COMMITTED_WRITE_WATERMARK_FAILED";
      throw error;
    }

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
