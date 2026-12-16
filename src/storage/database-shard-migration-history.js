
/*
 * BALABASE DATABASE SHARD MIGRATION HISTORY
 * Module: Persistent Migration History Store
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Stores migration metadata only.
 * Does not move or delete user database records.
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

export class DatabaseShardMigrationHistoryError extends Error {
  constructor(message, code = "MIGRATION_HISTORY_ERROR") {
    super(message);
    this.name = "DatabaseShardMigrationHistoryError";
    this.code = code;
  }
}

const VALID_STATUSES = new Set([
  "PLANNED",
  "RUNNING",
  "COPIED_AND_VERIFIED",
  "FAILED",
  "CANCELLED",
  "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
]);

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;

function validateString(value, label, maxLength = 128) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maxLength
  ) {
    throw new DatabaseShardMigrationHistoryError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value.trim();
}

function validateStatus(status) {
  if (!VALID_STATUSES.has(status)) {
    throw new DatabaseShardMigrationHistoryError(
      "Invalid migration status.",
      "INVALID_STATUS"
    );
  }

  return status;
}

function validateInteger(value, label, minimum, maximum) {
  if (
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new DatabaseShardMigrationHistoryError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value;
}

function parseJson(value) {
  if (value === null || value === undefined) {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export class DatabaseShardMigrationHistory {
  constructor(options = {}) {
    const databasePath =
      options.databasePath ||
      "./data/balabase-migration-history.sqlite";

    if (
      typeof databasePath !== "string" ||
      !databasePath.trim()
    ) {
      throw new DatabaseShardMigrationHistoryError(
        "A valid database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    this.databasePath = path.resolve(databasePath);

    mkdirSync(path.dirname(this.databasePath), {
      recursive: true
    });

    this.database = new DatabaseSync(this.databasePath);

    this.database.exec("PRAGMA foreign_keys = ON");
    this.database.exec("PRAGMA busy_timeout = 5000");

    this.closed = false;

    this.initialize();
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationHistoryError(
        "Migration history store is closed.",
        "STORE_CLOSED"
      );
    }
  }

  initialize() {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS shard_migration_history (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        source_shard_id TEXT NOT NULL,
        destination_shard_id TEXT NOT NULL,
        status TEXT NOT NULL,
        collection_count INTEGER NOT NULL DEFAULT 0,
        record_count INTEGER NOT NULL DEFAULT 0,
        checksum TEXT,
        error_code TEXT,
        error_message TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_migration_history_user_project
      ON shard_migration_history (
        user_id,
        project_id,
        created_at DESC
      );

      CREATE INDEX IF NOT EXISTS
        idx_migration_history_status
      ON shard_migration_history (
        status,
        updated_at DESC
      );

      CREATE INDEX IF NOT EXISTS
        idx_migration_history_shards
      ON shard_migration_history (
        source_shard_id,
        destination_shard_id
      );
    `);
  }

  create(input = {}) {
    this.ensureOpen();

    if (!input || typeof input !== "object") {
      throw new DatabaseShardMigrationHistoryError(
        "Migration history input is required.",
        "INVALID_INPUT"
      );
    }

    const planId = validateString(input.planId, "plan ID");
    const userId = validateString(input.userId, "user ID");
    const projectId = validateString(input.projectId, "project ID");
    const sourceShardId = validateString(
      input.sourceShardId,
      "source shard ID"
    );
    const destinationShardId = validateString(
      input.destinationShardId,
      "destination shard ID"
    );
    const status = validateStatus(input.status || "PLANNED");

    if (sourceShardId === destinationShardId) {
      throw new DatabaseShardMigrationHistoryError(
        "Source and destination shards must differ.",
        "SAME_SHARD"
      );
    }

    const now = new Date().toISOString();
    const id = randomUUID();

    const metadata = input.metadata === undefined
      ? null
      : JSON.stringify(input.metadata);

    this.database.prepare(`
      INSERT INTO shard_migration_history (
        id,
        plan_id,
        user_id,
        project_id,
        source_shard_id,
        destination_shard_id,
        status,
        collection_count,
        record_count,
        checksum,
        error_code,
        error_message,
        metadata_json,
        created_at,
        started_at,
        completed_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      planId,
      userId,
      projectId,
      sourceShardId,
      destinationShardId,
      status,
      0,
      0,
      null,
      null,
      null,
      metadata,
      now,
      null,
      null,
      now
    );

    return this.getByPlanId(planId, userId);
  }

  update(planId, userId, changes = {}) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");

    if (!changes || typeof changes !== "object") {
      throw new DatabaseShardMigrationHistoryError(
        "Update data is required.",
        "INVALID_INPUT"
      );
    }

    const existing = this.getByPlanId(id, ownerId);

    if (!existing) {
      throw new DatabaseShardMigrationHistoryError(
        "Migration history record not found.",
        "HISTORY_NOT_FOUND"
      );
    }

    const allowed = new Set([
      "status",
      "collectionCount",
      "recordCount",
      "checksum",
      "errorCode",
      "errorMessage",
      "startedAt",
      "completedAt",
      "metadata"
    ]);

    for (const key of Object.keys(changes)) {
      if (!allowed.has(key)) {
        throw new DatabaseShardMigrationHistoryError(
          `Field ${key} cannot be updated.`,
          "FIELD_NOT_ALLOWED"
        );
      }
    }

    const status = changes.status === undefined
      ? existing.status
      : validateStatus(changes.status);

    const collectionCount = changes.collectionCount === undefined
      ? existing.collectionCount
      : validateInteger(
          changes.collectionCount,
          "collection count",
          0,
          Number.MAX_SAFE_INTEGER
        );

    const recordCount = changes.recordCount === undefined
      ? existing.recordCount
      : validateInteger(
          changes.recordCount,
          "record count",
          0,
          Number.MAX_SAFE_INTEGER
        );

    const checksumValue = changes.checksum === undefined
      ? existing.checksum
      : changes.checksum;

    if (
      checksumValue !== null &&
      checksumValue !== undefined &&
      (
        typeof checksumValue !== "string" ||
        checksumValue.length > 128
      )
    ) {
      throw new DatabaseShardMigrationHistoryError(
        "Invalid checksum.",
        "INVALID_CHECKSUM"
      );
    }

    const errorCode = changes.errorCode === undefined
      ? existing.errorCode
      : changes.errorCode;

    const errorMessage = changes.errorMessage === undefined
      ? existing.errorMessage
      : changes.errorMessage;

    const startedAt = changes.startedAt === undefined
      ? existing.startedAt
      : changes.startedAt;

    const completedAt = changes.completedAt === undefined
      ? existing.completedAt
      : changes.completedAt;

    const metadataJson = changes.metadata === undefined
      ? existing.metadataJson
      : JSON.stringify(changes.metadata);

    for (const [value, label, maximum] of [
      [errorCode, "error code", 128],
      [errorMessage, "error message", 2000],
      [startedAt, "start timestamp", 64],
      [completedAt, "completion timestamp", 64]
    ]) {
      if (
        value !== null &&
        value !== undefined &&
        (
          typeof value !== "string" ||
          value.length > maximum
        )
      ) {
        throw new DatabaseShardMigrationHistoryError(
          `Invalid ${label}.`,
          "INVALID_INPUT"
        );
      }
    }

    const now = new Date().toISOString();

    this.database.prepare(`
      UPDATE shard_migration_history
      SET
        status = ?,
        collection_count = ?,
        record_count = ?,
        checksum = ?,
        error_code = ?,
        error_message = ?,
        metadata_json = ?,
        started_at = ?,
        completed_at = ?,
        updated_at = ?
      WHERE plan_id = ?
        AND user_id = ?
    `).run(
      status,
      collectionCount,
      recordCount,
      checksumValue ?? null,
      errorCode ?? null,
      errorMessage ?? null,
      metadataJson,
      startedAt ?? null,
      completedAt ?? null,
      now,
      id,
      ownerId
    );

    return this.getByPlanId(id, ownerId);
  }

  mapRow(row) {
    if (!row) {
      return null;
    }

    return Object.freeze({
      id: row.id,
      planId: row.plan_id,
      userId: row.user_id,
      projectId: row.project_id,
      sourceShardId: row.source_shard_id,
      destinationShardId: row.destination_shard_id,
      status: row.status,
      collectionCount: row.collection_count,
      recordCount: row.record_count,
      checksum: row.checksum,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      metadata: parseJson(row.metadata_json),
      metadataJson: row.metadata_json,
      createdAt: row.created_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      updatedAt: row.updated_at
    });
  }

  getByPlanId(planId, userId) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");

    const row = this.database.prepare(`
      SELECT *
      FROM shard_migration_history
      WHERE plan_id = ?
        AND user_id = ?
      LIMIT 1
    `).get(id, ownerId);

    return this.mapRow(row);
  }

  getById(id, userId) {
    this.ensureOpen();

    const historyId = validateString(id, "history ID");
    const ownerId = validateString(userId, "user ID");

    const row = this.database.prepare(`
      SELECT *
      FROM shard_migration_history
      WHERE id = ?
        AND user_id = ?
      LIMIT 1
    `).get(historyId, ownerId);

    return this.mapRow(row);
  }

  listByProject(userId, projectId, options = {}) {
    this.ensureOpen();

    const ownerId = validateString(userId, "user ID");
    const project = validateString(projectId, "project ID");

    const limit = options.limit === undefined
      ? DEFAULT_PAGE_SIZE
      : validateInteger(
          options.limit,
          "page size",
          1,
          MAX_PAGE_SIZE
        );

    const offset = options.offset === undefined
      ? 0
      : validateInteger(
          options.offset,
          "page offset",
          0,
          Number.MAX_SAFE_INTEGER
        );

    const rows = this.database.prepare(`
      SELECT *
      FROM shard_migration_history
      WHERE user_id = ?
        AND project_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ?
      OFFSET ?
    `).all(ownerId, project, limit, offset);

    return rows.map(row => this.mapRow(row));
  }

  countByProject(userId, projectId) {
    this.ensureOpen();

    const ownerId = validateString(userId, "user ID");
    const project = validateString(projectId, "project ID");

    const result = this.database.prepare(`
      SELECT COUNT(*) AS total
      FROM shard_migration_history
      WHERE user_id = ?
        AND project_id = ?
    `).get(ownerId, project);

    return result.total;
  }

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    this.database.close();
    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
}
