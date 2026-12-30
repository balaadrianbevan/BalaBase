/*
 * BALABASE AUTHORIZATION SQLITE SCHEMA
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

export const AUTHORIZATION_SCHEMA_VERSION = 1;

export const AUTHORIZATION_SCHEMA = Object.freeze([
  /* Current persistence adapters. */
  `CREATE TABLE IF NOT EXISTS restore_authorization_revocations (
    authorization_id TEXT PRIMARY KEY,
    revoked_at INTEGER NOT NULL,
    reason TEXT NOT NULL,
    evidence TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS restore_authorization_replays (
    replay_key TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_restore_authorization_replays_expiry
    ON restore_authorization_replays(expires_at)`,
  `CREATE TABLE IF NOT EXISTS restore_authorization_audit (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    authorization_id TEXT,
    principal_id TEXT,
    resource_id TEXT,
    occurred_at INTEGER NOT NULL,
    evidence_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_restore_authorization_audit_time
    ON restore_authorization_audit(occurred_at)`,

  /* Compatibility tables used by the hash-chain and SQLite adapters. */
  `CREATE TABLE IF NOT EXISTS balabase_restore_authorization_revocations (
    authorization_id TEXT PRIMARY KEY,
    record_json TEXT NOT NULL,
    revoked_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS balabase_restore_authorization_replays (
    authorization_id TEXT PRIMARY KEY,
    record_json TEXT NOT NULL,
    claimed_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_balabase_restore_authorization_replay_expiry
    ON balabase_restore_authorization_replays(expires_at)`,
  `CREATE TABLE IF NOT EXISTS balabase_restore_authorization_audit (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    event_json TEXT NOT NULL,
    previous_hash TEXT NOT NULL,
    entry_hash TEXT NOT NULL UNIQUE,
    recorded_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_balabase_restore_authorization_audit_time
    ON balabase_restore_authorization_audit(recorded_at)`
]);

export function initializeRestoreAuthorizationSchema(database) {
  if (!database || typeof database.exec !== "function") {
    throw new TypeError("A SQLite-compatible database is required.");
  }
  for (const statement of AUTHORIZATION_SCHEMA) {
    database.exec(statement);
  }
  return AUTHORIZATION_SCHEMA_VERSION;
}