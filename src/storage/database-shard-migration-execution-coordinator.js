
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTION COORDINATOR
 * Module: Persistent Execution Claims and Fencing
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Persistent execution ownership.
 * - Monotonically increasing fencing tokens.
 * - Atomic claim acquisition.
 * - No automatic expired-claim takeover.
 * - Explicit ownership verification.
 * - No migration data modification.
 */

import { DatabaseSync } from "node:sqlite";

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
    `);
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
        SELECT plan_id, owner_id, fencing_token, state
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

  release({
    planId,
    ownerId,
    fencingToken,
    outcomePersisted = false
  } = {}) {
    this.assertOpen();

    if (outcomePersisted !== true) {
      throw new DatabaseShardMigrationExecutionCoordinatorError(
        "Execution outcome must be persisted before releasing ownership.",
        "OUTCOME_NOT_PERSISTED"
      );
    }

    this.assertOwnership({
      planId,
      ownerId,
      fencingToken
    });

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

    return {
      released: true,
      planId,
      ownerId,
      fencingToken
    };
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
