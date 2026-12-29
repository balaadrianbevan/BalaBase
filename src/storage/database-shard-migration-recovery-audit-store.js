
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY AUDIT STORE
 * Module: Persistent SQLite Migration and Recovery Audit Store
 * Version: 1.1.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Features:
 * - Persistent SQLite audit records.
 * - Append-only database triggers.
 * - Project and actor-scoped retrieval.
 * - Migration planning and execution audit events.
 * - Recovery authorization and outcome records.
 * - Pagination and record counting.
 * - Input and metadata validation.
 *
 * Security:
 * - No update operation.
 * - No delete operation.
 * - No automatic data removal.
 * - No cross-actor record retrieval.
 * - Explicit event and decision allowlists.
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";
import { runSQLiteCommittedWrite } from "./sqlite-committed-write-operation.js";

export class DatabaseShardMigrationRecoveryAuditStoreError
  extends Error {
  constructor(
    message,
    code = "RECOVERY_AUDIT_STORE_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationRecoveryAuditStoreError";
    this.code = code;
  }
}

const EVENT_TYPES = new Set([
  // Recovery events.
  "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
  "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED",
  "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED",
  "DATABASE_SHARD_MIGRATION_RECOVERY_DENIED",

  // Migration API events.
  "DATABASE_SHARD_MIGRATION_HISTORY_LIST",
  "DATABASE_SHARD_MIGRATION_PLAN",
  "DATABASE_SHARD_MIGRATION_HISTORY_READ",
  "DATABASE_SHARD_MIGRATION_EXECUTE",
  "DATABASE_SHARD_MIGRATION_CANCEL"
]);

const DECISIONS = new Set([
  "AUTHORIZED",
  "DENIED"
]);

const OUTCOMES = new Set([
  "REQUESTED",
  "SUCCEEDED",
  "FAILED",
  "DENIED",
  "UNKNOWN"
]);

const MAX_METADATA_BYTES = 16384;

function validateString(
  value,
  label,
  maxLength = 128
) {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.trim().length > maxLength
  ) {
    throw new DatabaseShardMigrationRecoveryAuditStoreError(
      `Invalid ${label}.`,
      "INVALID_AUDIT_INPUT"
    );
  }

  return value.trim();
}

function validateOptionalString(
  value,
  label,
  maxLength = 128
) {
  if (value === undefined || value === null) {
    return null;
  }

  return validateString(value, label, maxLength);
}

function validateEnum(value, allowed, label) {
  if (
    typeof value !== "string" ||
    !allowed.has(value)
  ) {
    throw new DatabaseShardMigrationRecoveryAuditStoreError(
      `Invalid ${label}.`,
      "INVALID_AUDIT_INPUT"
    );
  }

  return value;
}

function serializeMetadata(metadata) {
  if (metadata === undefined || metadata === null) {
    return null;
  }

  if (
    typeof metadata !== "object" ||
    Array.isArray(metadata)
  ) {
    throw new DatabaseShardMigrationRecoveryAuditStoreError(
      "Audit metadata must be an object.",
      "INVALID_AUDIT_METADATA"
    );
  }

  let serialized;

  try {
    serialized = JSON.stringify(metadata);
  } catch {
    throw new DatabaseShardMigrationRecoveryAuditStoreError(
      "Audit metadata could not be serialized.",
      "INVALID_AUDIT_METADATA"
    );
  }

  if (typeof serialized !== "string") {
    throw new DatabaseShardMigrationRecoveryAuditStoreError(
      "Audit metadata could not be serialized.",
      "INVALID_AUDIT_METADATA"
    );
  }

  if (
    Buffer.byteLength(serialized, "utf8") >
    MAX_METADATA_BYTES
  ) {
    throw new DatabaseShardMigrationRecoveryAuditStoreError(
      "Audit metadata exceeds the permitted size.",
      "AUDIT_METADATA_TOO_LARGE"
    );
  }

  return serialized;
}

function mapRow(row) {
  if (!row) {
    return null;
  }

  let metadata = null;

  if (row.metadata_json !== null) {
    try {
      metadata = JSON.parse(row.metadata_json);
    } catch {
      throw new DatabaseShardMigrationRecoveryAuditStoreError(
        "Stored audit metadata is invalid.",
        "CORRUPT_AUDIT_METADATA"
      );
    }
  }

  return Object.freeze({
    id: row.id,
    actorUserId: row.actor_user_id,
    projectId: row.project_id,
    resourceId: row.resource_id,
    eventType: row.event_type,
    permission: row.permission,
    decision: row.decision,
    outcome: row.outcome,
    errorCode: row.error_code,
    metadata,
    createdAt: row.created_at
  });
}

export class DatabaseShardMigrationRecoveryAuditStore {
  constructor({
    databasePath =
      "./data/balabase-migration-recovery-audit.sqlite"
  } = {}) {
    if (
      typeof databasePath !== "string" ||
      databasePath.trim() === ""
    ) {
      throw new DatabaseShardMigrationRecoveryAuditStoreError(
        "A valid database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    this.databasePath = resolve(databasePath);
    this.closed = false;

    mkdirSync(dirname(this.databasePath), {
      recursive: true
    });

    try {
      this.database = new DatabaseSync(
        this.databasePath
      );

      this.database.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS
        database_shard_migration_recovery_audit (
          id TEXT PRIMARY KEY,

          actor_user_id TEXT NOT NULL,

          project_id TEXT NOT NULL,

          resource_id TEXT NOT NULL,

          event_type TEXT NOT NULL,

          permission TEXT NOT NULL,

          decision TEXT NOT NULL,

          outcome TEXT NOT NULL,

          error_code TEXT,

          metadata_json TEXT,

          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS
        idx_migration_recovery_audit_actor_project
        ON database_shard_migration_recovery_audit (
          actor_user_id,
          project_id,
          created_at DESC
        );

        CREATE INDEX IF NOT EXISTS
        idx_migration_recovery_audit_resource
        ON database_shard_migration_recovery_audit (
          resource_id,
          created_at DESC
        );

        CREATE INDEX IF NOT EXISTS
        idx_migration_recovery_audit_event
        ON database_shard_migration_recovery_audit (
          event_type,
          created_at DESC
        );

        CREATE TRIGGER IF NOT EXISTS
        migration_recovery_audit_no_update
        BEFORE UPDATE ON
        database_shard_migration_recovery_audit
        BEGIN
          SELECT RAISE(
            ABORT,
            'Migration audit records are immutable'
          );
        END;

        CREATE TRIGGER IF NOT EXISTS
        migration_recovery_audit_no_delete
        BEFORE DELETE ON
        database_shard_migration_recovery_audit
        BEGIN
          SELECT RAISE(
            ABORT,
            'Migration audit records cannot be deleted'
          );
        END;
      `);

      this.watermark = new SQLiteCommittedWriteWatermark(this.database);

      this.insertStatement = this.database.prepare(`
        INSERT INTO database_shard_migration_recovery_audit (
          id,
          actor_user_id,
          project_id,
          resource_id,
          event_type,
          permission,
          decision,
          outcome,
          error_code,
          metadata_json,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      this.getStatement = this.database.prepare(`
        SELECT *
        FROM database_shard_migration_recovery_audit
        WHERE id = ?
          AND actor_user_id = ?
          AND project_id = ?
      `);

      this.listStatement = this.database.prepare(`
        SELECT *
        FROM database_shard_migration_recovery_audit
        WHERE actor_user_id = ?
          AND project_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
        OFFSET ?
      `);

      this.countStatement = this.database.prepare(`
        SELECT COUNT(*) AS total
        FROM database_shard_migration_recovery_audit
        WHERE actor_user_id = ?
          AND project_id = ?
      `);

    } catch (error) {
      try {
        this.database?.close();
      } catch {
        // Preserve the original construction error.
      }

      throw new DatabaseShardMigrationRecoveryAuditStoreError(
        `Could not initialize recovery audit storage: ${error.message}`,
        "AUDIT_DATABASE_INITIALIZATION_FAILED"
      );
    }
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationRecoveryAuditStoreError(
        "Recovery audit store is closed.",
        "AUDIT_STORE_CLOSED"
      );
    }
  }

  /*
   * Append one immutable audit record.
   *
   * Supports:
   * - Migration API events.
   * - Migration recovery events.
   *
   * Decision:
   * AUTHORIZED or DENIED.
   *
   * Outcome:
   * REQUESTED, SUCCEEDED, FAILED,
   * DENIED or UNKNOWN.
   */

  write(event = {}) {
    this.ensureOpen();

    const id = randomUUID();

    const actorUserId = validateString(
      event.actorUserId,
      "actor user ID"
    );

    const projectId = validateString(
      event.projectId,
      "project ID"
    );

    const resourceId = validateString(
      event.resourceId,
      "resource ID"
    );

    const eventType = validateEnum(
      event.eventType,
      EVENT_TYPES,
      "event type"
    );

    const permission = validateString(
      event.permission,
      "permission"
    );

    const decision = validateEnum(
      event.decision,
      DECISIONS,
      "authorization decision"
    );

    const outcome = validateEnum(
      event.outcome ?? "REQUESTED",
      OUTCOMES,
      "migration outcome"
    );

    const errorCode = validateOptionalString(
      event.errorCode,
      "error code"
    );

    const metadataJson = serializeMetadata(
      event.metadata
    );

    const createdAt = new Date().toISOString();

    try {
      runSQLiteCommittedWrite(this.database, this.watermark, () => {
        this.insertStatement.run(
          id, actorUserId, projectId, resourceId, eventType,
          permission, decision, outcome, errorCode, metadataJson, createdAt
        );
      });
    } catch (error) {
      throw new DatabaseShardMigrationRecoveryAuditStoreError(
        `Could not append audit record: ${error.message}`,
        "AUDIT_WRITE_FAILED"
      );
    }

    return this.getById(
      id,
      actorUserId,
      projectId
    );
  }

  /*
   * Retrieve one record.
   * Both actor and project must match.
   */

  getById(id, actorUserId, projectId) {
    this.ensureOpen();

    id = validateString(id, "audit ID");

    actorUserId = validateString(
      actorUserId,
      "actor user ID"
    );

    projectId = validateString(
      projectId,
      "project ID"
    );

    const row = this.getStatement.get(
      id,
      actorUserId,
      projectId
    );

    return mapRow(row);
  }

  /*
   * List audit records belonging to an actor
   * within the specified project.
   */

  listByProject(
    actorUserId,
    projectId,
    {
      limit = 100,
      offset = 0
    } = {}
  ) {
    this.ensureOpen();

    actorUserId = validateString(
      actorUserId,
      "actor user ID"
    );

    projectId = validateString(
      projectId,
      "project ID"
    );

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 500
    ) {
      throw new DatabaseShardMigrationRecoveryAuditStoreError(
        "Limit must be between 1 and 500.",
        "INVALID_PAGINATION"
      );
    }

    if (
      !Number.isSafeInteger(offset) ||
      offset < 0
    ) {
      throw new DatabaseShardMigrationRecoveryAuditStoreError(
        "Offset must be a non-negative integer.",
        "INVALID_PAGINATION"
      );
    }

    const rows = this.listStatement.all(
      actorUserId,
      projectId,
      limit,
      offset
    );

    return rows.map(mapRow);
  }

  /*
   * Count records within the same actor/project scope.
   */

  countByProject(actorUserId, projectId) {
    this.ensureOpen();

    actorUserId = validateString(
      actorUserId,
      "actor user ID"
    );

    projectId = validateString(
      projectId,
      "project ID"
    );

    const result = this.countStatement.get(
      actorUserId,
      projectId
    );

    return Number(result.total);
  }

  /*
   * Check the database connection.
   */

  checkConnection() {
    this.ensureOpen();

    try {
      const result = this.database.prepare(
        "PRAGMA quick_check"
      ).get();

      return result?.quick_check === "ok";

    } catch {
      return false;
    }
  }

  /*
   * Close storage.
   * Closing does not delete audit records.
   */

  close() {
    if (this.closed) {
      return;
    }

    this.database.close();
    this.closed = true;
  }
}
