
/*
 * BALABASE DATABASE SHARD MIGRATION MANAGER
 * Module: Safe Shard Migration Planning and Validation
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * IMPORTANT:
 * This module is planning-only.
 * It does not copy, delete, or reroute database records.
 */

import { createHash, randomUUID } from "node:crypto";

export class DatabaseShardMigrationError extends Error {
  constructor(message, code = "SHARD_MIGRATION_ERROR") {
    super(message);
    this.name = "DatabaseShardMigrationError";
    this.code = code;
  }
}

const MAX_PLANS = 1000;
const PLAN_TTL_MS = 60 * 60 * 1000;
const MAX_CONFLICT_DETAILS = 20;

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 128
  ) {
    throw new DatabaseShardMigrationError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value.trim();
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }

  for (const child of Object.values(value)) {
    deepFreeze(child);
  }

  return Object.freeze(value);
}

function calculateChecksum(collections, records) {
  return createHash("sha256")
    .update(JSON.stringify({ collections, records }))
    .digest("hex");
}

function readTenantSnapshot(database, userId, projectId) {
  const collections = database.prepare(`
    SELECT
      id,
      user_id,
      project_id,
      name,
      description,
      fields_json,
      schema_version,
      database_version,
      created_at,
      updated_at
    FROM database_collections
    WHERE user_id = ?
      AND project_id = ?
    ORDER BY id ASC
  `).all(userId, projectId);

  const records = database.prepare(`
    SELECT
      id,
      collection_id,
      user_id,
      project_id,
      data_json,
      created_at,
      updated_at
    FROM database_records
    WHERE user_id = ?
      AND project_id = ?
    ORDER BY id ASC
  `).all(userId, projectId);

  return {
    collections,
    records,
    checksum: calculateChecksum(collections, records)
  };
}

function inspectDestinationConflicts(
  database,
  userId,
  projectId,
  collections,
  records
) {
  const conflicts = [];
  let conflictCount = 0;

  const collectionById = database.prepare(`
    SELECT id
    FROM database_collections
    WHERE id = ?
    LIMIT 1
  `);

  const collectionByName = database.prepare(`
    SELECT id
    FROM database_collections
    WHERE user_id = ?
      AND project_id = ?
      AND name = ?
    LIMIT 1
  `);

  for (const collection of collections) {
    const idMatch = collectionById.get(collection.id);
    const nameMatch = collectionByName.get(
      userId,
      projectId,
      collection.name
    );

    if (idMatch || nameMatch) {
      conflictCount++;

      if (conflicts.length < MAX_CONFLICT_DETAILS) {
        conflicts.push({
          type: "collection",
          sourceId: collection.id,
          conflictingId: idMatch?.id || nameMatch?.id || null,
          reason: idMatch
            ? "COLLECTION_ID_EXISTS"
            : "COLLECTION_NAME_EXISTS"
        });
      }
    }
  }

  const recordById = database.prepare(`
    SELECT id
    FROM database_records
    WHERE id = ?
    LIMIT 1
  `);

  for (const record of records) {
    const match = recordById.get(record.id);

    if (match) {
      conflictCount++;

      if (conflicts.length < MAX_CONFLICT_DETAILS) {
        conflicts.push({
          type: "record",
          sourceId: record.id,
          conflictingId: match.id,
          reason: "RECORD_ID_EXISTS"
        });
      }
    }
  }

  return {
    conflictCount,
    conflicts,
    detailsTruncated: conflictCount > conflicts.length
  };
}

export class DatabaseShardMigrationManager {
  constructor(options = {}) {
    if (
      !options ||
      typeof options !== "object" ||
      !options.shardedAdapter
    ) {
      throw new DatabaseShardMigrationError(
        "A valid sharded storage adapter is required.",
        "SHARDED_ADAPTER_REQUIRED"
      );
    }

    const adapter = options.shardedAdapter;

    if (
      typeof adapter.getShardForProject !== "function" ||
      typeof adapter.ensureOpen !== "function" ||
      !(adapter.adapters instanceof Map) ||
      !adapter.shardManager
    ) {
      throw new DatabaseShardMigrationError(
        "The supplied adapter does not support safe migration planning.",
        "INVALID_SHARDED_ADAPTER"
      );
    }

    this.adapter = adapter;
    this.plans = new Map();
  }

  ensureOpen() {
    this.adapter.ensureOpen();
  }

  getDatabase(shardId) {
    const adapter = this.adapter.adapters.get(shardId);

    if (!adapter || !adapter.database) {
      throw new DatabaseShardMigrationError(
        `Database connection for shard ${shardId} is unavailable.`,
        "SHARD_DATABASE_UNAVAILABLE"
      );
    }

    return adapter.database;
  }

  cleanupExpiredPlans() {
    const now = Date.now();

    for (const [planId, plan] of this.plans) {
      if (now - plan.createdAtMs > PLAN_TTL_MS) {
        this.plans.delete(planId);
      }
    }
  }

  async planMigration(input = {}) {
    this.ensureOpen();
    this.cleanupExpiredPlans();

    if (this.plans.size >= MAX_PLANS) {
      throw new DatabaseShardMigrationError(
        "The maximum number of active migration plans has been reached.",
        "MAX_PLANS_REACHED"
      );
    }

    if (!input || typeof input !== "object") {
      throw new DatabaseShardMigrationError(
        "Migration input is required.",
        "INVALID_INPUT"
      );
    }

    const userId = validateId(input.userId, "user ID");
    const projectId = validateId(input.projectId, "project ID");
    const destinationShardId = validateId(
      input.destinationShardId,
      "destination shard ID"
    );

    const sourceRoute = this.adapter.getShardForProject(
      userId,
      projectId
    );

    const sourceShardId = sourceRoute.shardId;

    if (sourceShardId === destinationShardId) {
      throw new DatabaseShardMigrationError(
        "Source and destination shards must be different.",
        "SAME_SOURCE_AND_DESTINATION"
      );
    }

    const destinationShard = this.adapter.shardManager.getShard(
      destinationShardId
    );

    if (!destinationShard) {
      throw new DatabaseShardMigrationError(
        "Destination shard does not exist.",
        "DESTINATION_SHARD_NOT_FOUND"
      );
    }

    if (!destinationShard.enabled) {
      throw new DatabaseShardMigrationError(
        "Destination shard is disabled.",
        "DESTINATION_SHARD_DISABLED"
      );
    }

    const sourceDatabase = this.getDatabase(sourceShardId);
    const destinationDatabase = this.getDatabase(
      destinationShardId
    );

    const snapshot = readTenantSnapshot(
      sourceDatabase,
      userId,
      projectId
    );

    const destinationCheck = inspectDestinationConflicts(
      destinationDatabase,
      userId,
      projectId,
      snapshot.collections,
      snapshot.records
    );

    const createdAt = new Date().toISOString();
    const planId = randomUUID();

    const plan = {
      planId,
      status: "PLANNED",
      mode: "PREVIEW_ONLY",
      userId,
      projectId,
      sourceShardId,
      destinationShardId,
      collectionCount: snapshot.collections.length,
      recordCount: snapshot.records.length,
      sourceChecksum: snapshot.checksum,
      destinationConflictCount: destinationCheck.conflictCount,
      destinationConflicts: destinationCheck.conflicts,
      conflictDetailsTruncated: destinationCheck.detailsTruncated,
      readyForCopy: destinationCheck.conflictCount === 0,
      createdAt,
      createdAtMs: Date.now(),
      expiresAt: new Date(
        Date.now() + PLAN_TTL_MS
      ).toISOString()
    };

    this.plans.set(planId, deepFreeze(plan));

    return deepFreeze({
      ...plan,
      createdAtMs: undefined
    });
  }

  getPlan(planId) {
    this.ensureOpen();
    this.cleanupExpiredPlans();

    const id = validateId(planId, "migration plan ID");
    const plan = this.plans.get(id);

    if (!plan) {
      throw new DatabaseShardMigrationError(
        "Migration plan does not exist or has expired.",
        "PLAN_NOT_FOUND"
      );
    }

    const { createdAtMs, ...publicPlan } = plan;

    return deepFreeze({ ...publicPlan });
  }

  async validatePlan(planId) {
    this.ensureOpen();
    this.cleanupExpiredPlans();

    const id = validateId(planId, "migration plan ID");
    const plan = this.plans.get(id);

    if (!plan) {
      throw new DatabaseShardMigrationError(
        "Migration plan does not exist or has expired.",
        "PLAN_NOT_FOUND"
      );
    }

    const currentRoute = this.adapter.getShardForProject(
      plan.userId,
      plan.projectId
    );

    if (currentRoute.shardId !== plan.sourceShardId) {
      return deepFreeze({
        valid: false,
        code: "SOURCE_ROUTE_CHANGED",
        message: "The project's source shard assignment has changed."
      });
    }

    const destinationShard = this.adapter.shardManager.getShard(
      plan.destinationShardId
    );

    if (!destinationShard || !destinationShard.enabled) {
      return deepFreeze({
        valid: false,
        code: "DESTINATION_UNAVAILABLE",
        message: "The destination shard is missing or disabled."
      });
    }

    const sourceDatabase = this.getDatabase(plan.sourceShardId);
    const destinationDatabase = this.getDatabase(
      plan.destinationShardId
    );

    const currentSnapshot = readTenantSnapshot(
      sourceDatabase,
      plan.userId,
      plan.projectId
    );

    if (currentSnapshot.checksum !== plan.sourceChecksum) {
      return deepFreeze({
        valid: false,
        code: "SOURCE_DATA_CHANGED",
        message: "Source data changed after the plan was created."
      });
    }

    const destinationCheck = inspectDestinationConflicts(
      destinationDatabase,
      plan.userId,
      plan.projectId,
      currentSnapshot.collections,
      currentSnapshot.records
    );

    if (destinationCheck.conflictCount > 0) {
      return deepFreeze({
        valid: false,
        code: "DESTINATION_CONFLICT",
        conflictCount: destinationCheck.conflictCount,
        conflicts: destinationCheck.conflicts,
        detailsTruncated: destinationCheck.detailsTruncated
      });
    }

    return deepFreeze({
      valid: true,
      code: "PLAN_VALID",
      message: "The migration plan passed its read-only validation.",
      planId: plan.planId,
      sourceShardId: plan.sourceShardId,
      destinationShardId: plan.destinationShardId,
      collectionCount: plan.collectionCount,
      recordCount: plan.recordCount,
      sourceChecksum: currentSnapshot.checksum
    });
  }

  cancelPlan(planId) {
    this.ensureOpen();

    const id = validateId(planId, "migration plan ID");

    if (!this.plans.has(id)) {
      return {
        success: false,
        code: "PLAN_NOT_FOUND"
      };
    }

    this.plans.delete(id);

    return {
      success: true,
      planId: id,
      status: "CANCELLED"
    };
  }

  getStatus() {
    this.ensureOpen();
    this.cleanupExpiredPlans();

    return deepFreeze({
      mode: "PREVIEW_ONLY",
      executionEnabled: false,
      activePlans: this.plans.size,
      maximumPlans: MAX_PLANS,
      planLifetimeMs: PLAN_TTL_MS
    });
  }

  clearExpiredPlans() {
    this.ensureOpen();

    const before = this.plans.size;
    this.cleanupExpiredPlans();

    return {
      removed: before - this.plans.size,
      remaining: this.plans.size
    };
  }
}
