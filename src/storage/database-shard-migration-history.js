/*
 * BALABASE DATABASE SHARD MIGRATION HISTORY
 * Module: Persistent Migration History and Recovery Assessment Store
 * Version: 1.1.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Stores migration metadata, recovery assessment leases,
 * and recovery audit events.
 *
 * SECURITY:
 * - Preserves existing migration history.
 * - User and project scoped access.
 * - Atomic recovery assessment claims.
 * - Expiring assessment leases.
 * - Append-only recovery audit events.
 * - No automatic migration replay.
 * - No source record deletion.
 * - No routing changes.
 *
 * Recovery claims reserve assessment only.
 * They do not prove that an executor has stopped.
 */

import { DatabaseSync } from "node:sqlite";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";
import { runSQLiteCommittedWrite } from "./sqlite-committed-write-operation.js";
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

const RECOVERY_ELIGIBLE_STATUSES = new Set([
  "RUNNING",
  "FAILED",
  "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
]);

const RECOVERY_EVENT_TYPES = new Set([
  "ASSESSMENT_STARTED",
  "SOURCE_CHECKED",
  "DESTINATION_CHECKED",
  "ASSESSMENT_COMPLETED",
  "ASSESSMENT_RELEASED",
  "MANUAL_INTERVENTION_REQUIRED"
]);

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;
const DEFAULT_RECOVERY_LEASE_MS = 60_000;
const MIN_RECOVERY_LEASE_MS = 5_000;
const MAX_RECOVERY_LEASE_MS = 300_000;
const MAX_RECOVERY_DETAILS_LENGTH = 16_384;

function fail(message, code = "INVALID_INPUT") {
  throw new DatabaseShardMigrationHistoryError(message, code);
}

function validateString(value, label, maxLength = 128) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maxLength
  ) {
    fail(`Invalid ${label}.`);
  }

  return value.trim();
}

function validateStatus(status) {
  if (!VALID_STATUSES.has(status)) {
    fail("Invalid migration status.", "INVALID_STATUS");
  }

  return status;
}

function validateInteger(value, label, minimum, maximum) {
  if (
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    fail(`Invalid ${label}.`);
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

function serializeJson(value, label) {
  let serialized;

  try {
    serialized = JSON.stringify(value);
  } catch {
    fail(`Invalid ${label}.`);
  }

  if (typeof serialized !== "string") {
    fail(`Invalid ${label}.`);
  }

  return serialized;
}

function validateEventType(eventType) {
  if (!RECOVERY_EVENT_TYPES.has(eventType)) {
    fail("Invalid recovery event type.", "INVALID_EVENT_TYPE");
  }

  return eventType;
}

function mapRecoveryEvent(row) {
  if (!row) {
    return null;
  }

  return Object.freeze({
    id: row.id,
    planId: row.plan_id,
    userId: row.user_id,
    projectId: row.project_id,
    actorId: row.actor_id,
    eventType: row.event_type,
    details: parseJson(row.details_json),
    createdAt: row.created_at
  });
}

function mapRecoveryClaim(row) {
  if (!row) {
    return null;
  }

  const expired = Date.parse(row.expires_at) <= Date.now();

  return Object.freeze({
    planId: row.plan_id,
    userId: row.user_id,
    projectId: row.project_id,
    claimId: row.claim_id,
    actorId: row.actor_id,
    claimedAt: row.claimed_at,
    expiresAt: row.expires_at,
    expired
  });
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
      fail(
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
    this.watermark = new SQLiteCommittedWriteWatermark(this.database);
  }

  ensureOpen() {
    if (this.closed) {
      fail(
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

      CREATE TABLE IF NOT EXISTS shard_migration_recovery_claims (
        plan_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        claim_id TEXT NOT NULL UNIQUE,
        actor_id TEXT NOT NULL,
        claimed_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY (plan_id)
          REFERENCES shard_migration_history(plan_id)
          ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS
        idx_migration_recovery_claim_owner
      ON shard_migration_recovery_claims (
        user_id,
        project_id,
        expires_at
      );

      CREATE TABLE IF NOT EXISTS shard_migration_recovery_events (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (plan_id)
          REFERENCES shard_migration_history(plan_id)
          ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS
        idx_migration_recovery_events_plan
      ON shard_migration_recovery_events (
        user_id,
        project_id,
        plan_id,
        created_at DESC,
        id DESC
      );
    `);
  }

  create(input = {}) {
    this.ensureOpen();

    if (!input || typeof input !== "object") {
      fail("Migration history input is required.");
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
      fail(
        "Source and destination shards must differ.",
        "SAME_SHARD"
      );
    }

    const now = new Date().toISOString();
    const id = randomUUID();

    const metadata = input.metadata === undefined
      ? null
      : serializeJson(input.metadata, "metadata");

    runSQLiteCommittedWrite(this.database, this.watermark, () =>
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
    )
    );

    return this.getByPlanId(planId, userId);
  }

  update(planId, userId, changes = {}) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");

    if (!changes || typeof changes !== "object") {
      fail("Update data is required.");
    }

    const existing = this.getByPlanId(id, ownerId);

    if (!existing) {
      fail(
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
        fail(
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
      fail("Invalid checksum.", "INVALID_CHECKSUM");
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
      : serializeJson(changes.metadata, "metadata");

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
        fail(`Invalid ${label}.`);
      }
    }

    const now = new Date().toISOString();

    runSQLiteCommittedWrite(this.database, this.watermark, () =>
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
    )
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

  insertRecoveryEvent(input, { inTransaction = false } = {}) {
    const eventId = randomUUID();
    const createdAt = new Date().toISOString();

    const detailsJson = serializeJson(
      input.details === undefined ? {} : input.details,
      "recovery event details"
    );

    if (detailsJson.length > MAX_RECOVERY_DETAILS_LENGTH) {
      fail(
        "Recovery event details are too large.",
        "EVENT_DETAILS_TOO_LARGE"
      );
    }

    const insert = () => {
      this.database.prepare(`
      INSERT INTO shard_migration_recovery_events (
        id,
        plan_id,
        user_id,
        project_id,
        actor_id,
        event_type,
        details_json,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      eventId,
      input.planId,
      input.userId,
      input.projectId,
      input.actorId,
      input.eventType,
      detailsJson,
      createdAt
    );

    const row = this.database.prepare(`
      SELECT *
      FROM shard_migration_recovery_events
      WHERE id = ?
        AND user_id = ?
        AND project_id = ?
      LIMIT 1
    `).get(eventId, input.userId, input.projectId);

      return mapRecoveryEvent(row);
    };

    return inTransaction
      ? insert()
      : runSQLiteCommittedWrite(this.database, this.watermark, insert);
  }

  claimRecoveryAssessment(
    planId,
    userId,
    projectId,
    actorId,
    options = {}
  ) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");
    const project = validateString(projectId, "project ID");
    const actor = validateString(actorId, "actor ID");

    if (!options || typeof options !== "object") {
      fail("Recovery claim options are invalid.");
    }

    const leaseMs = options.leaseMs === undefined
      ? DEFAULT_RECOVERY_LEASE_MS
      : validateInteger(
          options.leaseMs,
          "recovery lease duration",
          MIN_RECOVERY_LEASE_MS,
          MAX_RECOVERY_LEASE_MS
        );

    const claimId = randomUUID();
    const claimedAt = new Date();
    const expiresAt = new Date(
      claimedAt.getTime() + leaseMs
    );

    const claimedAtIso = claimedAt.toISOString();
    const expiresAtIso = expiresAt.toISOString();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      // Recheck ownership, project, and status while holding
      // the write lock. This prevents a stale pre-lock check.
      const history = this.database.prepare(`
        SELECT *
        FROM shard_migration_history
        WHERE plan_id = ?
          AND user_id = ?
          AND project_id = ?
        LIMIT 1
      `).get(id, ownerId, project);

      if (!history) {
        fail(
          "Migration history record not found.",
          "HISTORY_NOT_FOUND"
        );
      }

      if (!RECOVERY_ELIGIBLE_STATUSES.has(history.status)) {
        fail(
          "Migration is not eligible for recovery assessment.",
          "RECOVERY_NOT_ELIGIBLE"
        );
      }

      const existingClaim = this.database.prepare(`
        SELECT *
        FROM shard_migration_recovery_claims
        WHERE plan_id = ?
      `).get(id);

      if (
        existingClaim &&
        existingClaim.expires_at > claimedAtIso
      ) {
        fail(
          "A recovery assessment is already claimed.",
          "RECOVERY_ALREADY_CLAIMED"
        );
      }

      this.database.prepare(`
        INSERT INTO shard_migration_recovery_claims (
          plan_id,
          user_id,
          project_id,
          claim_id,
          actor_id,
          claimed_at,
          expires_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(plan_id) DO UPDATE SET
          user_id = excluded.user_id,
          project_id = excluded.project_id,
          claim_id = excluded.claim_id,
          actor_id = excluded.actor_id,
          claimed_at = excluded.claimed_at,
          expires_at = excluded.expires_at
        WHERE shard_migration_recovery_claims.expires_at
          <= excluded.claimed_at
      `).run(
        id,
        ownerId,
        project,
        claimId,
        actor,
        claimedAtIso,
        expiresAtIso
      );

      const storedClaim = this.database.prepare(`
        SELECT *
        FROM shard_migration_recovery_claims
        WHERE plan_id = ?
          AND user_id = ?
          AND project_id = ?
          AND claim_id = ?
      `).get(id, ownerId, project, claimId);

      if (!storedClaim) {
        fail(
          "Recovery assessment claim could not be acquired.",
          "RECOVERY_ALREADY_CLAIMED"
        );
      }

      const event = this.insertRecoveryEvent({
        planId: id,
        userId: ownerId,
        projectId: project,
        actorId: actor,
        eventType: "ASSESSMENT_STARTED",
        details: {
          claimId,
          leaseMs,
          assessmentOnly: true
        }
      }, { inTransaction: true });

      this.watermark.recordCommittedWrite({ transactionId: randomUUID() });
      this.database.exec("COMMIT");

      return Object.freeze({
        assessmentOnly: true,
        claim: mapRecoveryClaim(storedClaim),
        event
      });
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the original failure.
      }

      throw error;
    }
  }

  recordRecoveryEvent(
    planId,
    userId,
    projectId,
    actorId,
    eventType,
    details = {}
  ) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");
    const project = validateString(projectId, "project ID");
    const actor = validateString(actorId, "actor ID");
    const type = validateEventType(eventType);

    const history = this.database.prepare(`
      SELECT plan_id
      FROM shard_migration_history
      WHERE plan_id = ?
        AND user_id = ?
        AND project_id = ?
      LIMIT 1
    `).get(id, ownerId, project);

    if (!history) {
      fail(
        "Migration history record not found.",
        "HISTORY_NOT_FOUND"
      );
    }

    return this.insertRecoveryEvent({
      planId: id,
      userId: ownerId,
      projectId: project,
      actorId: actor,
      eventType: type,
      details
    });
  }

  getRecoveryAssessmentClaim(planId, userId, projectId) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");
    const project = validateString(projectId, "project ID");

    const row = this.database.prepare(`
      SELECT *
      FROM shard_migration_recovery_claims
      WHERE plan_id = ?
        AND user_id = ?
        AND project_id = ?
      LIMIT 1
    `).get(id, ownerId, project);

    return mapRecoveryClaim(row);
  }

  releaseRecoveryAssessment(
    planId,
    userId,
    projectId,
    actorId,
    claimId
  ) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");
    const project = validateString(projectId, "project ID");
    const actor = validateString(actorId, "actor ID");
    const claim = validateString(claimId, "claim ID");

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const existing = this.database.prepare(`
        SELECT *
        FROM shard_migration_recovery_claims
        WHERE plan_id = ?
          AND user_id = ?
          AND project_id = ?
          AND claim_id = ?
          AND actor_id = ?
      `).get(id, ownerId, project, claim, actor);

      if (!existing) {
        fail(
          "Recovery assessment claim not found.",
          "RECOVERY_CLAIM_NOT_FOUND"
        );
      }

      this.database.prepare(`
        DELETE FROM shard_migration_recovery_claims
        WHERE plan_id = ?
          AND user_id = ?
          AND project_id = ?
          AND claim_id = ?
          AND actor_id = ?
      `).run(id, ownerId, project, claim, actor);

      const event = this.insertRecoveryEvent({
        planId: id,
        userId: ownerId,
        projectId: project,
        actorId: actor,
        eventType: "ASSESSMENT_RELEASED",
        details: {
          claimId: claim
        }
      }, { inTransaction: true });

      this.watermark.recordCommittedWrite({ transactionId: randomUUID() });
      this.database.exec("COMMIT");

      return Object.freeze({
        success: true,
        released: true,
        event
      });
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the original failure.
      }

      throw error;
    }
  }

  listRecoveryEvents(
    planId,
    userId,
    projectId,
    options = {}
  ) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = validateString(userId, "user ID");
    const project = validateString(projectId, "project ID");

    if (!options || typeof options !== "object") {
      fail("Recovery event options are invalid.");
    }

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
      FROM shard_migration_recovery_events
      WHERE plan_id = ?
        AND user_id = ?
        AND project_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ?
      OFFSET ?
    `).all(
      id,
      ownerId,
      project,
      limit,
      offset
    );

    return rows.map(mapRecoveryEvent);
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
