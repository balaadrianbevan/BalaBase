/*
 * BALABASE POSTGRESQL COMMITTED-WRITE LEDGER
 * Advances the recovery watermark inside the same transaction as each write.
 * FOR THE GLORY OF YAHUAH
 */
import { randomUUID } from "node:crypto";

const validSchema = value => typeof value === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(value);
const quote = value => '"' + value + '"';

export async function ensurePostgresCommitLedger({ pool, schemaName = "balabase" } = {}) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  if (!validSchema(schemaName)) throw new TypeError("Invalid PostgreSQL schema name.");
  const schema = quote(schemaName);
  await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ${schema}."balabase_recovery_watermark" (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    committed_sequence BIGINT NOT NULL CHECK (committed_sequence >= 0),
    last_transaction_id TEXT,
    committed_at TIMESTAMPTZ
  )`);
  await pool.query(`INSERT INTO ${schema}."balabase_recovery_watermark"
    (singleton_id, committed_sequence, last_transaction_id, committed_at)
    VALUES (1, 0, NULL, NULL) ON CONFLICT (singleton_id) DO NOTHING`);
  return { success: true, schemaName };
}

export async function runPostgresWriteTransaction({
  pool, schemaName = "balabase", callback, ownerId, transactionId = randomUUID(),
  clock = () => new Date()
} = {}) {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function")
    throw new TypeError("A compatible PostgreSQL pool is required.");
  if (!validSchema(schemaName)) throw new TypeError("Invalid PostgreSQL schema name.");
  if (typeof callback !== "function") throw new TypeError("A transaction callback is required.");
  if (typeof transactionId !== "string" || !transactionId.trim() || transactionId.length > 128)
    throw new TypeError("A valid transaction ID is required.");
  await ensurePostgresCommitLedger({ pool, schemaName });
  const schema = quote(schemaName);
  const client = await pool.connect();
  let began = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    began = true;
    if (ownerId !== undefined && ownerId !== null) {
      if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128)
        throw new TypeError("A valid owner ID is required.");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [ownerId]);
    }
    const result = await callback(client);
    const committedAt = clock();
    if (!(committedAt instanceof Date) || !Number.isFinite(committedAt.getTime()))
      throw new TypeError("The commit ledger clock returned an invalid date.");
    const updated = await client.query(`UPDATE ${schema}."balabase_recovery_watermark"
      SET committed_sequence = committed_sequence + 1,
          last_transaction_id = $1, committed_at = $2
      WHERE singleton_id = 1 RETURNING committed_sequence`,
    [transactionId, committedAt.toISOString()]);
    if (updated.rowCount !== 1) throw new Error("PostgreSQL committed-write watermark row is missing.");
    await client.query("COMMIT");
    began = false;
    return result;
  } catch (error) {
    if (began) {
      try { await client.query("ROLLBACK"); }
      catch (rollbackError) {
        releaseError = rollbackError;
        throw new AggregateError([error, rollbackError], "PostgreSQL write and rollback both failed.");
      }
    } else releaseError = error;
    throw error;
  } finally {
    client.release(releaseError);
  }
}
