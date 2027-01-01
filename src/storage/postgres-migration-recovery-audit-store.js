/*
 * BALABASE POSTGRESQL MIGRATION RECOVERY AUDIT SCHEMA
 * Creates the immutable audit relation required by platform snapshots.
 * FOR THE GLORY OF YAHUAH
 */
const validSchema = value => typeof value === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(value);
const ident = value => '"' + value + '"';

export class PostgresDatabaseShardMigrationRecoveryAuditStore {
  constructor({ pool, schemaName = "balabase" } = {}) {
    if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
    if (!validSchema(schemaName)) throw new TypeError("Invalid PostgreSQL schema name.");
    this.pool = pool;
    this.schemaName = schemaName;
    this.schema = ident(schemaName);
    this.ready = null;
    this.closed = false;
  }

  async ensureReady() {
    if (this.closed) throw new Error("PostgreSQL migration recovery audit store is closed.");
    if (!this.ready) {
      this.ready = this.initialize().catch(error => {
        this.ready = null;
        throw error;
      });
    }
    return this.ready;
  }

  async initialize() {
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${this.schema}`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}."database_shard_migration_recovery_audit" (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      permission TEXT NOT NULL,
      decision TEXT NOT NULL,
      outcome TEXT NOT NULL,
      error_code TEXT,
      metadata_json JSONB,
      created_at TIMESTAMPTZ NOT NULL
    )`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_migration_recovery_audit_actor_project
      ON ${this.schema}."database_shard_migration_recovery_audit"(actor_user_id, project_id, created_at DESC)`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_migration_recovery_audit_resource
      ON ${this.schema}."database_shard_migration_recovery_audit"(resource_id, created_at DESC)`);
    await this.pool.query(`CREATE OR REPLACE FUNCTION ${this.schema}.prevent_migration_recovery_audit_mutation()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Migration recovery audit records are immutable';
      END;
      $$`);
    await this.pool.query(`DROP TRIGGER IF EXISTS migration_recovery_audit_no_mutation
      ON ${this.schema}."database_shard_migration_recovery_audit"`);
    await this.pool.query(`CREATE TRIGGER migration_recovery_audit_no_mutation
      BEFORE UPDATE OR DELETE ON ${this.schema}."database_shard_migration_recovery_audit"
      FOR EACH ROW EXECUTE FUNCTION ${this.schema}.prevent_migration_recovery_audit_mutation()`);
  }

  async close() {
    this.closed = true;
  }
}
