
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTION COORDINATOR
 * Module: Persistent Execution Claims and Durable Completion Receipts
 * Version: 1.1.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Persistent execution ownership.
 * - Monotonically increasing fencing tokens.
 * - Atomic claim acquisition.
 * - Atomic completion receipt and claim release.
 * - No automatic expired-claim takeover.
 * - No migration data modification.
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";

export class DatabaseShardMigrationExecutionCoordinatorError
  extends Error {
  constructor(message, code = "EXECUTION_COORDINATION_ERROR") {
    super(message);
    this.name =
      "DatabaseShardMigrationExecutionCoordinatorError";
    this.code = code;
  }
}

function validId(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 256;
}

function validToken(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function serializeOutcome(outcome) {
  if (
    !outcome ||
    typeof outcome !== "object" ||
    Array.isArray(outcome) ||
    typeof outcome.status !== "string" ||
    outcome.status.trim().length === 0 ||
    outcome.status.length > 64
  ) {
    throw new DatabaseShardMigrationExecutionCoordinatorError(
      "A structured completion outcome with a valid status is required.",
      "INVALID_COMPLETION_OUTCOME"
    );
  }

  let serialized;

  try {
    serialized = JSON.stringify(outcome);
  } catch {
    throw new DatabaseShardMigrationExecutionCoordinatorError(
      "The completion outcome must be JSON serializable.",
      "INVALID_COMPLETION_OUTCOME"
    );
  }

  if (
    typeof serialized !== "string" ||
    serialized.length > 65536
  ) {
    throw new DatabaseShardMigrationExecutionCoordinatorError(
      "The completion outcome is too large.",
      "COMPLETION_OUTCOME_TOO_LARGE"
    );
  }

  return serialized;
}

export class DatabaseShardMigrationExecutionCoordinator {
  constructor({ databasePath = ":memory:" } = {}) {
    if (
      typeof databasePath !== "string" ||
      databasePath.trim().length === 0
    ) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "A valid database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    this.database = new DatabaseSync(databasePath);
    this.closed = false;

    this.database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS
      shard_migration_execution_epochs (
        plan_id TEXT PRIMARY KEY,
        last_fencing_token INTEGER NOT NULL
          CHECK(last_fencing_token > 0),
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS
      shard_migration_execution_claims (
        plan_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        fencing_token INTEGER NOT NULL,
        acquired_at TEXT NOT NULL,
        state TEXT NOT NULL
          CHECK(state IN ('ACTIVE')),
        FOREIGN KEY(plan_id)
          REFERENCES shard_migration_execution_epochs(plan_id)
      );

      CREATE INDEX IF NOT EXISTS
      idx_shard_execution_claims_owner
      ON shard_migration_execution_claims(owner_id);

      CREATE TABLE IF NOT EXISTS
      shard_migration_execution_completions (
        plan_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        fencing_token INTEGER NOT NULL,
        outcome_status TEXT NOT NULL,
        outcome_json TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        PRIMARY KEY(plan_id, fencing_token)
      );

      CREATE INDEX IF NOT EXISTS
      idx_shard_execution_completions_owner
      ON shard_migration_execution_completions(owner_id);
    `);
    this.watermark = new SQLiteCommittedWriteWatermark(this.database);
  }

  assertOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "Execution coordinator is closed.",
        "COORDINATOR_CLOSED"
      );
    }
  }

  acquire({ planId, ownerId } = {}) {
    this.assertOpen();

    if (!validId(planId) || !validId(ownerId)) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "Valid plan and owner IDs are required.",
        "INVALID_EXECUTION_IDENTITY"
      );
    }

    const now = new Date().toISOString();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const existing = this.database.prepare(`
        SELECT plan_id
        FROM shard_migration_execution_claims
        WHERE plan_id = ?
      `).get(planId);

      if (existing) {
        throw new DatabaseShardMigrationExecutionCoordinatorError(
          "This migration already has a persistent execution claim.",
          "EXECUTION_ALREADY_CLAIMED"
        );
      }

      const epoch = this.database.prepare(`
        SELECT last_fencing_token
        FROM shard_migration_execution_epochs
        WHERE plan_id = ?
      `).get(planId);

      const nextToken = epoch
        ? Number(epoch.last_fencing_token) + 1
        : 1;

      if (!Number.isSafeInteger(nextToken)) {
        throw new DatabaseShardMigrationExecutionCoordinatorError(
          "Fencing token limit reached.",
          "FENCING_TOKEN_EXHAUSTED"
        );
      }

      this.database.prepare(`
        INSERT INTO shard_migration_execution_epochs (
          plan_id,
          last_fencing_token,
          updated_at
        )
        VALUES (?, ?, ?)
        ON CONFLICT(plan_id) DO UPDATE SET
          last_fencing_token = excluded.last_fencing_token,
          updated_at = excluded.updated_at
      `).run(planId, nextToken, now);

      this.database.prepare(`
        INSERT INTO shard_migration_execution_claims (
          plan_id,
          owner_id,
          fencing_token,
          acquired_at,
          state
        )
        VALUES (?, ?, ?, ?, 'ACTIVE')
      `).run(planId, ownerId, nextToken, now);

      this.watermark.recordCommittedWrite({ transactionId: randomUUID() });
      this.database.exec("COMMIT");

      return {
        planId,
        ownerId,
        fencingToken: nextToken,
        acquiredAt: now,
        state: "ACTIVE"
      };
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the original error.
      }

      if (
        error instanceof
        DatabaseShardMigrationExecutionCoordinatorError
      ) {
        throw error;
      }

      throw new DatabaseShardMigrationExecutionCoordinatorError(
        `Execution claim acquisition failed: ${error.message}`,
        "EXECUTION_CLAIM_FAILED"
      );
    }
  }

  assertOwnership({ planId, ownerId, fencingToken } = {}) {
    this.assertOpen();

    if (
      !validId(planId) ||
      !validId(ownerId) ||
      !validToken(fencingToken)
    ) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "Valid ownership details are required.",
        "INVALID_OWNERSHIP_DETAILS"
      );
    }

    const claim = this.database.prepare(`
      SELECT plan_id, owner_id, fencing_token, state
      FROM shard_migration_execution_claims
      WHERE plan_id = ?
    `).get(planId);

    if (
      !claim ||
      claim.owner_id !== ownerId ||
      Number(claim.fencing_token) !== fencingToken ||
      claim.state !== "ACTIVE"
    ) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "Execution ownership is missing or no longer valid.",
        "EXECUTION_OWNERSHIP_LOST"
      );
    }

    return true;
  }

  getClaim(planId) {
    this.assertOpen();

    if (!validId(planId)) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "A valid plan ID is required.",
        "INVALID_PLAN_ID"
      );
    }

    const claim = this.database.prepare(`
      SELECT
        plan_id AS planId,
        owner_id AS ownerId,
        fencing_token AS fencingToken,
        acquired_at AS acquiredAt,
        state
      FROM shard_migration_execution_claims
      WHERE plan_id = ?
    `).get(planId);

    return claim
      ? {
          ...claim,
          fencingToken: Number(claim.fencingToken)
        }
      : null;
  }

  /*
   * Writes the durable completion receipt and removes the active
   * claim in one SQLite transaction.
   *
   * The old outcomePersisted boolean is deliberately not accepted.
   * The receipt in this database is the coordinator's durable
   * completion record.
   */
  release({
    planId,
    ownerId,
    fencingToken,
    outcome
  } = {}) {
    this.assertOpen();

    const outcomeJson = serializeOutcome(outcome);
    const recordedAt = new Date().toISOString();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.assertOwnership({
        planId,
        ownerId,
        fencingToken
      });

      this.database.prepare(`
        INSERT INTO shard_migration_execution_completions (
          plan_id,
          owner_id,
          fencing_token,
          outcome_status,
          outcome_json,
          recorded_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        planId,
        ownerId,
        fencingToken,
        outcome.status,
        outcomeJson,
        recordedAt
      );

      const result = this.database.prepare(`
        DELETE FROM shard_migration_execution_claims
        WHERE plan_id = ?
          AND owner_id = ?
          AND fencing_token = ?
          AND state = 'ACTIVE'
      `).run(planId, ownerId, fencingToken);

      if (Number(result.changes) !== 1) {
        throw new DatabaseShardMigrationExecutionCoordinatorError(
          "Execution claim could not be safely released.",
          "EXECUTION_RELEASE_FAILED"
        );
      }

      this.watermark.recordCommittedWrite({ transactionId: randomUUID() });
      this.database.exec("COMMIT");

      return {
        released: true,
        planId,
        ownerId,
        fencingToken,
        outcomeStatus: outcome.status,
        recordedAt
      };
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the original error.
      }

      if (
        error instanceof
        DatabaseShardMigrationExecutionCoordinatorError
      ) {
        throw error;
      }

      throw new DatabaseShardMigrationExecutionCoordinatorError(
        `Completion receipt could not be committed: ${error.message}`,
        "COMPLETION_RECEIPT_FAILED"
      );
    }
  }

  getCompletion(planId, fencingToken) {
    this.assertOpen();

    if (!validId(planId) || !validToken(fencingToken)) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "Valid plan ID and fencing token are required.",
        "INVALID_COMPLETION_IDENTITY"
      );
    }

    const row = this.database.prepare(`
      SELECT
        plan_id AS planId,
        owner_id AS ownerId,
        fencing_token AS fencingToken,
        outcome_status AS outcomeStatus,
        outcome_json AS outcomeJson,
        recorded_at AS recordedAt
      FROM shard_migration_execution_completions
      WHERE plan_id = ?
        AND fencing_token = ?
    `).get(planId, fencingToken);

    if (!row) {
      return null;
    }

    return {
      planId: row.planId,
      ownerId: row.ownerId,
      fencingToken: Number(row.fencingToken),
      outcomeStatus: row.outcomeStatus,
      outcome: JSON.parse(row.outcomeJson),
      recordedAt: row.recordedAt
    };
  }

  listCompletions() {
    this.assertOpen();

    return this.database.prepare(`
      SELECT
        plan_id AS planId,
        owner_id AS ownerId,
        fencing_token AS fencingToken,
        outcome_status AS outcomeStatus,
        outcome_json AS outcomeJson,
        recorded_at AS recordedAt
      FROM shard_migration_execution_completions
      ORDER BY recorded_at ASC, plan_id ASC
    `).all().map(row => ({
      planId: row.planId,
      ownerId: row.ownerId,
      fencingToken: Number(row.fencingToken),
      outcomeStatus: row.outcomeStatus,
      outcome: JSON.parse(row.outcomeJson),
      recordedAt: row.recordedAt
    }));
  }

  listClaims() {
    this.assertOpen();

    return this.database.prepare(`
      SELECT
        plan_id AS planId,
        owner_id AS ownerId,
        fencing_token AS fencingToken,
        acquired_at AS acquiredAt,
        state
      FROM shard_migration_execution_claims
      ORDER BY acquired_at ASC, plan_id ASC
    `).all().map(claim => ({
      ...claim,
      fencingToken: Number(claim.fencingToken)
    }));
  }

  close() {
    if (this.closed) {
      return;
    }

    this.database.close();
    this.closed = true;
  }
}
