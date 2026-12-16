
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTOR
 * Module: Transactional Shard Data Transfer
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Source records are preserved.
 * Automatic routing changes are disabled.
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

function insertTenantData(database, data) {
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

  async executeMigration(planId) {
    this.ensureOpen();

    if (typeof planId !== "string" || !planId.trim()) {
      throw new DatabaseShardMigrationExecutorError(
        "A valid migration plan ID is required.",
        "INVALID_PLAN_ID"
      );
    }

    const id = planId.trim();

    if (this.executions.has(id)) {
      throw new DatabaseShardMigrationExecutorError(
        "This migration plan has already been executed by this executor.",
        "MIGRATION_ALREADY_EXECUTED"
      );
    }

    const plan = this.manager.getPlan(id);

    if (!plan.readyForCopy) {
      throw new DatabaseShardMigrationExecutorError(
        "The migration plan contains destination conflicts.",
        "PLAN_NOT_READY"
      );
    }

    const validation = await this.manager.validatePlan(id);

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

      // Start an atomic destination write transaction.
      destinationDatabase.exec("BEGIN IMMEDIATE");
      destinationTransactionStarted = true;

      // Recheck destination conflicts inside the transaction.
      ensureNoConflicts(destinationDatabase, sourceData);

      insertTenantData(destinationDatabase, sourceData);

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

      destinationDatabase.exec("COMMIT");
      destinationTransactionStarted = false;
      destinationCommitted = true;

      // End the source read transaction.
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
        "MIGRATION_EXECUTION_FAILED"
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
      mode: "CONTROLLED_EXECUTION",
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
