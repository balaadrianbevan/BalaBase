/*
 * BALABASE AUTHORIZATION SQLITE SCHEMA
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export const AUTHORIZATION_SCHEMA_VERSION = 1;

export const AUTHORIZATION_SCHEMA = Object.freeze([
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
  `CREATE TABLE IF NOT EXISTS balabase_restore_authorization_audit (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    event_json TEXT NOT NULL,
    previous_hash TEXT NOT NULL,
    entry_hash TEXT NOT NULL UNIQUE,
    recorded_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_restore_auth_replay_expiry
    ON balabase_restore_authorization_replays(expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_restore_auth_audit_time
    ON balabase_restore_authorization_audit(recorded_at)`
]);


export function initializeRestoreAuthorizationSchema(database) {
  if (!database || typeof database.exec !== "function") {
    throw new TypeError("A SQLite-compatible database with exec() is required.");
  }

  for (const statement of AUTHORIZATION_SCHEMA) {
    database.exec(statement);
  }

  return Object.freeze({
    version: AUTHORIZATION_SCHEMA_VERSION,
    initialized: true
  });
}
