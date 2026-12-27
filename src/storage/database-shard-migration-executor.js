
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTOR
 * Module: Fenced Transactional Shard Data Transfer
 * Version: 1.1.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Execution ownership fencing.
 * - Ownership verification before critical operations.
 * - Transactional destination writes.
 * - Source records are preserved.
 * - Automatic routing changes are disabled.
 */

import { createHash } from "node:crypto";

export class DatabaseShardMigrationExecutorError extends Error {
  constructor(message, code = "MIGRATION_EXECUTION_ERROR") {
    super(message);
    this.name = "DatabaseShardMigrationExecutorError";
    this.code = code;
  }
}

function checksum(collections, records) {
  return createHash("sha256")
    .update(JSON.stringify({ collections, records }))
    .digest("hex");
}

function assertFence(assertOwnership) {
  if (typeof assertOwnership !== "function") {
    throw new DatabaseShardMigrationExecutorError(
      "A valid execution ownership check is required.",
      "EXECUTION_FENCE_REQUIRED"
    );
  }

  const result = assertOwnership();

  if (result === false) {
    throw new DatabaseShardMigrationExecutorError(
      "Migration execution ownership has been lost.",
      "EXECUTION_OWNERSHIP_LOST"
    );
  }

  if (result && typeof result.then === "function") {
    throw new DatabaseShardMigrationExecutorError(
      "Execution ownership checks must be synchronous.",
      "ASYNC_EXECUTION_FENCE_NOT_SUPPORTED"
    );
  }

  return true;
}

function readTenantData(database, userId, projectId) {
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

  return { collections, records };
}

function insertTenantData(database, data, assertOwnership) {
  const insertCollection = database.prepare(`
    INSERT INTO database_collections (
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
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertRecord = database.prepare(`
    INSERT INTO database_records (
      id,
      collection_id,
      user_id,
      project_id,
      data_json,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const collection of data.collections) {
    assertFence(assertOwnership);

    insertCollection.run(
      collection.id,
      collection.user_id,
      collection.project_id,
      collection.name,
      collection.description,
      collection.fields_json,
      collection.schema_version,
      collection.database_version,
      collection.created_at,
      collection.updated_at
    );
  }

  for (const record of data.records) {
    assertFence(assertOwnership);

    insertRecord.run(
      record.id,
      record.collection_id,
      record.user_id,
      record.project_id,
      record.data_json,
      record.created_at,
      record.updated_at
    );
  }
}

function verifyCopiedData(database, sourceData, userId, projectId) {
  const copiedCollections = [];
  const copiedRecords = [];

  const collectionQuery = database.prepare(`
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
    WHERE id = ?
      AND user_id = ?
      AND project_id = ?
  `);

  const recordQuery = database.prepare(`
    SELECT
      id,
      collection_id,
      user_id,
      project_id,
      data_json,
      created_at,
      updated_at
    FROM database_records
    WHERE id = ?
      AND user_id = ?
      AND project_id = ?
  `);

  for (const collection of sourceData.collections) {
    const copied = collectionQuery.get(
      collection.id,
      userId,
      projectId
    );

    if (!copied) {
      throw new DatabaseShardMigrationExecutorError(
        `Collection ${collection.id} was not copied.`,
        "COLLECTION_VERIFICATION_FAILED"
      );
    }

    copiedCollections.push(copied);
  }

  for (const record of sourceData.records) {
    const copied = recordQuery.get(
      record.id,
      userId,
      projectId
    );

    if (!copied) {
      throw new DatabaseShardMigrationExecutorError(
        `Record ${record.id} was not copied.`,
        "RECORD_VERIFICATION_FAILED"
      );
    }

    copiedRecords.push(copied);
  }

  const sourceChecksum = checksum(
    sourceData.collections,
    sourceData.records
  );

  const destinationChecksum = checksum(
    copiedCollections,
    copiedRecords
  );

  if (sourceChecksum !== destinationChecksum) {
    throw new DatabaseShardMigrationExecutorError(
      "Source and destination checksums do not match.",
      "CHECKSUM_MISMATCH"
    );
  }

  return {
    verified: true,
    sourceChecksum,
    destinationChecksum,
    collectionCount: copiedCollections.length,
    recordCount: copiedRecords.length
  };
}

function ensureNoConflicts(database, data) {
  const collectionById = database.prepare(`
    SELECT id
    FROM database_collections
    WHERE id = ?
  `);

  const collectionByName = database.prepare(`
    SELECT id
    FROM database_collections
    WHERE user_id = ?
      AND project_id = ?
      AND name = ?
  `);

  const recordById = database.prepare(`
    SELECT id
    FROM database_records
    WHERE id = ?
  `);

  for (const collection of data.collections) {
    if (collectionById.get(collection.id)) {
      throw new DatabaseShardMigrationExecutorError(
        "A destination collection ID already exists.",
        "COLLECTION_ID_CONFLICT"
      );
    }

    if (
      collectionByName.get(
        collection.user_id,
        collection.project_id,
        collection.name
      )
    ) {
      throw new DatabaseShardMigrationExecutorError(
        "A destination collection name already exists.",
        "COLLECTION_NAME_CONFLICT"
      );
    }
  }

  for (const record of data.records) {
    if (recordById.get(record.id)) {
      throw new DatabaseShardMigrationExecutorError(
        "A destination record ID already exists.",
        "RECORD_ID_CONFLICT"
      );
    }
  }
}

export class DatabaseShardMigrationExecutor {
  constructor(options = {}) {
    if (!options.migrationManager) {
      throw new DatabaseShardMigrationExecutorError(
        "A migration manager is required.",
        "MIGRATION_MANAGER_REQUIRED"
      );
    }

    if (
      typeof options.migrationManager.getPlan !== "function" ||
      typeof options.migrationManager.validatePlan !== "function"
    ) {
      throw new DatabaseShardMigrationExecutorError(
        "Invalid migration manager.",
        "INVALID_MIGRATION_MANAGER"
      );
    }

    this.manager = options.migrationManager;
    this.adapter = this.manager.adapter;
    this.executions = new Map();
    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationExecutorError(
        "Migration executor is closed.",
        "EXECUTOR_CLOSED"
      );
    }

    this.adapter.ensureOpen();
  }

  getDatabase(shardId) {
    const shardAdapter = this.adapter.adapters.get(shardId);

    if (!shardAdapter || !shardAdapter.database) {
      throw new DatabaseShardMigrationExecutorError(
        `Database connection for ${shardId} is unavailable.`,
        "SHARD_DATABASE_UNAVAILABLE"
      );
    }

    return shardAdapter.database;
  }

  async executeMigration(planId, options = {}) {
    this.ensureOpen();

    if (typeof planId !== "string" || !planId.trim()) {
      throw new DatabaseShardMigrationExecutorError(
        "A valid migration plan ID is required.",
        "INVALID_PLAN_ID"
      );
    }

    const id = planId.trim();
    const assertOwnership = options?.assertOwnership;

    if (typeof assertOwnership !== "function") {
      throw new DatabaseShardMigrationExecutorError(
        "Migration execution requires a trusted ownership check.",
        "EXECUTION_FENCE_REQUIRED"
      );
    }

    if (this.executions.has(id)) {
      throw new DatabaseShardMigrationExecutorError(
        "This migration plan has already been executed by this executor.",
        "MIGRATION_ALREADY_EXECUTED"
      );
    }

    // Verify ownership before loading or validating execution state.
    assertFence(assertOwnership);

    const plan = this.manager.getPlan(id);

    if (!plan.readyForCopy) {
      throw new DatabaseShardMigrationExecutorError(
        "The migration plan contains destination conflicts.",
        "PLAN_NOT_READY"
      );
    }

    const validation = await this.manager.validatePlan(id);

    // Ownership may have changed while asynchronous validation ran.
    assertFence(assertOwnership);

    if (!validation.valid) {
      throw new DatabaseShardMigrationExecutorError(
        validation.message ||
          "Migration plan validation failed.",
        validation.code || "PLAN_VALIDATION_FAILED"
      );
    }

    const sourceDatabase = this.getDatabase(
      plan.sourceShardId
    );

    const destinationDatabase = this.getDatabase(
      plan.destinationShardId
    );

    if (sourceDatabase === destinationDatabase) {
      throw new DatabaseShardMigrationExecutorError(
        "Source and destination must use different database connections.",
        "SAME_DATABASE_CONNECTION"
      );
    }

    const status = {
      planId: id,
      status: "RUNNING",
      startedAt: new Date().toISOString(),
      sourceShardId: plan.sourceShardId,
      destinationShardId: plan.destinationShardId
    };

    this.executions.set(id, status);

    let sourceTransactionStarted = false;
    let destinationTransactionStarted = false;
    let destinationCommitted = false;

    try {
      // Fence immediately before starting the source transaction.
      assertFence(assertOwnership);

      // Hold a consistent source read snapshot.
      sourceDatabase.exec("BEGIN");
      sourceTransactionStarted = true;

      const sourceData = readTenantData(
        sourceDatabase,
        plan.userId,
        plan.projectId
      );

      const sourceChecksum = checksum(
        sourceData.collections,
        sourceData.records
      );

      if (sourceChecksum !== plan.sourceChecksum) {
        throw new DatabaseShardMigrationExecutorError(
          "Source data changed after migration planning.",
          "SOURCE_DATA_CHANGED"
        );
      }

      // Fence immediately before opening the destination write transaction.
      assertFence(assertOwnership);

      // Start an atomic destination write transaction.
      destinationDatabase.exec("BEGIN IMMEDIATE");
      destinationTransactionStarted = true;

      // Recheck destination conflicts inside the transaction.
      ensureNoConflicts(destinationDatabase, sourceData);

      // Each individual insertion checks current execution ownership.
      insertTenantData(
        destinationDatabase,
        sourceData,
        assertOwnership
      );

      // Verify the destination data before committing.
      assertFence(assertOwnership);

      const verification = verifyCopiedData(
        destinationDatabase,
        sourceData,
        plan.userId,
        plan.projectId
      );

      if (!verification.verified) {
        throw new DatabaseShardMigrationExecutorError(
          "Destination verification failed.",
          "DESTINATION_VERIFICATION_FAILED"
        );
      }

      // Fence immediately before the irreversible destination commit.
      assertFence(assertOwnership);

      destinationDatabase.exec("COMMIT");
      destinationTransactionStarted = false;
      destinationCommitted = true;

      /*
       * The destination has committed.
       * If ownership is lost from this point onward,
       * the result must be treated as uncertain.
       */

      // Fence before completing the source read transaction.
      assertFence(assertOwnership);

      sourceDatabase.exec("COMMIT");
      sourceTransactionStarted = false;

      const result = {
        planId: id,
        status: "COPIED_AND_VERIFIED",
        sourceShardId: plan.sourceShardId,
        destinationShardId: plan.destinationShardId,
        collectionCount: verification.collectionCount,
        recordCount: verification.recordCount,
        checksum: verification.sourceChecksum,
        sourcePreserved: true,
        routingChanged: false,
        startedAt: status.startedAt,
        completedAt: new Date().toISOString()
      };

      this.executions.set(id, result);

      return Object.freeze({ ...result });
    } catch (error) {
      let rollbackFailed = false;

      if (destinationTransactionStarted) {
        try {
          destinationDatabase.exec("ROLLBACK");
        } catch {
          rollbackFailed = true;
        }
      }

      if (sourceTransactionStarted) {
        try {
          sourceDatabase.exec("ROLLBACK");
        } catch {
          rollbackFailed = true;
        }
      }

      const failedStatus = {
        ...status,
        status: destinationCommitted
          ? "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
          : "FAILED",
        destinationCommitted,
        rollbackFailed,
        errorCode: error.code || "UNKNOWN_ERROR",
        failedAt: new Date().toISOString()
      };

      this.executions.set(id, failedStatus);

      if (error instanceof DatabaseShardMigrationExecutorError) {
        throw error;
      }

      throw new DatabaseShardMigrationExecutorError(
        `Migration execution failed: ${error.message}`,
        error.code || "MIGRATION_EXECUTION_FAILED"
      );
    }
  }

  getExecutionStatus(planId) {
    this.ensureOpen();

    const status = this.executions.get(planId);

    if (!status) {
      return null;
    }

    return Object.freeze({ ...status });
  }

  listExecutions() {
    this.ensureOpen();

    return Object.freeze(
      Array.from(this.executions.values()).map(
        execution => Object.freeze({ ...execution })
      )
    );
  }

  getStatus() {
    this.ensureOpen();

    return Object.freeze({
      mode: "FENCED_CONTROLLED_EXECUTION",
      executionFencingEnabled: true,
      automaticRoutingEnabled: false,
      sourceDeletionEnabled: false,
      executionCount: this.executions.size
    });
  }

  close() {
    this.closed = true;

    return {
      success: true,
      status: "CLOSED"
    };
  }
}
