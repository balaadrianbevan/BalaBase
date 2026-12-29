/*
 * BALABASE POSTGRESQL PLATFORM SNAPSHOT CONTRACT
 * Shared strict schema and row validation for backup and restore.
 * FOR THE GLORY OF YAHUAH
 */
export const POSTGRES_PLATFORM_SNAPSHOT_TABLES = Object.freeze({
  database_collections: ["id","user_id","project_id","name","description","fields_json","schema_version","database_version","created_at","updated_at"],
  database_records: ["id","collection_id","user_id","project_id","data_json","created_at","updated_at"],
  users: ["id","email","normalized_email","password_hash","status","email_verified_at","created_at","updated_at"],
  sessions: ["token_hash","user_id","created_at","expires_at"],
  projects: ["id","name","owner_user_id","created_at","updated_at"],
  project_members: ["project_id","user_id","role","created_at"],
  stored_files: ["id","owner_id","project_id","original_name","stored_name","content_type","size","created_at"],
  project_file_quotas: ["owner_id","project_id","max_bytes","max_files","updated_at"],
  project_file_usage: ["owner_id","project_id","used_bytes","used_files","reserved_bytes","reserved_files","updated_at"],
  owner_file_quotas: ["owner_id","max_bytes","max_files","updated_at"],
  file_upload_reservations: ["id","owner_id","project_id","size","created_at","expires_at"],
  file_upload_reservation_outcomes: ["reservation_id","owner_id","project_id","size","outcome","resolved_at"],
  file_operation_outbox: ["id","operation_type","owner_id","project_id","file_id","stored_name","size","release_quota","reservation_id","status","attempts","available_at","lease_until","lease_token","last_error","created_at","completed_at"],
  file_quota_releases: ["operation_id","owner_id","project_id","released_bytes","created_at"],
  database_shard_migration_recovery_audit: ["id","actor_user_id","project_id","resource_id","event_type","permission","decision","outcome","error_code","metadata_json","created_at"],
  balabase_recovery_watermark: ["singleton_id","committed_sequence","last_transaction_id","committed_at"]
});

const validSchema = value => typeof value === "string" &&
  /^[a-z][a-z0-9_]{0,62}$/.test(value);

export function validatePostgresPlatformSnapshotDocument(snapshot) {
  const expectedNames = Object.keys(POSTGRES_PLATFORM_SNAPSHOT_TABLES);
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      snapshot.version !== 1 ||
      typeof snapshot.snapshotId !== "string" || !snapshot.snapshotId.trim() ||
      !validSchema(snapshot.sourceSchema) ||
      snapshot.consistency !== "repeatable_read_read_only" ||
      !Number.isFinite(Date.parse(snapshot.createdAt)) ||
      !Array.isArray(snapshot.tables) ||
      snapshot.tables.length !== expectedNames.length) {
    throw new Error("PostgreSQL platform snapshot document metadata is invalid.");
  }

  for (let index = 0; index < expectedNames.length; index++) {
    const name = expectedNames[index];
    const columns = POSTGRES_PLATFORM_SNAPSHOT_TABLES[name];
    const table = snapshot.tables[index];
    if (!table || table.name !== name ||
        !Array.isArray(table.columns) ||
        table.columns.length !== columns.length ||
        table.columns.some((column, columnIndex) => column !== columns[columnIndex]) ||
        !Array.isArray(table.rows)) {
      throw new Error("PostgreSQL platform snapshot table contract is invalid: " + name);
    }
    for (const row of table.rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new Error("PostgreSQL platform snapshot row is invalid: " + name);
      }
      const keys = Object.keys(row);
      if (keys.length !== columns.length ||
          columns.some(column => !Object.hasOwn(row, column)) ||
          keys.some(column => !columns.includes(column))) {
        throw new Error("PostgreSQL platform snapshot row columns are incomplete or unexpected: " + name);
      }
    }
  }

  const watermarkRows = snapshot.tables.at(-1).rows;
  const watermark = watermarkRows[0];
  const sequence = Number(watermark?.committed_sequence);
  if (watermarkRows.length !== 1 ||
      Number(watermark.singleton_id) !== 1 ||
      !Number.isSafeInteger(sequence) || sequence < 0 ||
      (sequence === 0 &&
        (watermark.last_transaction_id !== null || watermark.committed_at !== null)) ||
      (sequence > 0 &&
        (typeof watermark.last_transaction_id !== "string" ||
         !watermark.last_transaction_id ||
         !Number.isFinite(Date.parse(watermark.committed_at))))) {
    throw new Error("PostgreSQL platform snapshot is missing a valid committed-write watermark.");
  }
  return true;
}
