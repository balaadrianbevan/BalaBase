
/*
 * BALABASE DATABASE SHARD MIGRATION STORAGE INSPECTOR
 * Module: Read-only Shard Inspection
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Read-only SQL inspection.
 * - Tenant and project isolation.
 * - No record modification.
 * - No routing modification.
 * - No automatic recovery authorization.
 */

import { createHash } from "node:crypto";

export class DatabaseShardMigrationStorageInspectorError extends Error {
  constructor(message, code = "SHARD_INSPECTION_ERROR") {
    super(message);
    this.name = "DatabaseShardMigrationStorageInspectorError";
    this.code = code;
  }
}

function checksum(collections, records) {
  return createHash("sha256")
    .update(JSON.stringify({ collections, records }))
    .digest("hex");
}

function validId(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 256;
}

export class DatabaseShardMigrationStorageInspector {
  constructor({ storageAdapter } = {}) {
    if (
      !storageAdapter ||
      !(storageAdapter.adapters instanceof Map)
    ) {
      throw new DatabaseShardMigrationStorageInspectorError(
        "A valid sharded storage adapter is required.",
        "INVALID_STORAGE_ADAPTER"
      );
    }

    this.storageAdapter = storageAdapter;
    this.closed = false;
  }

  getDatabase(shardId) {
    if (!validId(shardId)) {
      throw new DatabaseShardMigrationStorageInspectorError(
        "A valid shard ID is required.",
        "INVALID_SHARD_ID"
      );
    }

    const adapter = this.storageAdapter.adapters.get(shardId);

    if (!adapter || !adapter.database) {
      return null;
    }

    return adapter.database;
  }

  inspectShard({ shardId, userId, projectId } = {}) {
    if (this.closed) {
      throw new DatabaseShardMigrationStorageInspectorError(
        "Inspector is closed.",
        "INSPECTOR_CLOSED"
      );
    }

    if (!validId(userId) || !validId(projectId)) {
      throw new DatabaseShardMigrationStorageInspectorError(
        "Valid user and project IDs are required.",
        "INVALID_TENANT"
      );
    }

    const database = this.getDatabase(shardId);

    if (!database) {
      return {
        shardId,
        available: false,
        complete: false,
        collectionCount: null,
        recordCount: null,
        orphanRecordCount: null,
        checksum: null
      };
    }

    if (database.isTransaction) {
      throw new DatabaseShardMigrationStorageInspectorError(
        "Cannot inspect a database with an active transaction.",
        "ACTIVE_TRANSACTION"
      );
    }

    let transactionOpen = false;

    try {
      database.exec("BEGIN");
      transactionOpen = true;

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
        WHERE user_id = ? AND project_id = ?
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
        WHERE user_id = ? AND project_id = ?
        ORDER BY id ASC
      `).all(userId, projectId);

      const orphanResult = database.prepare(`
        SELECT COUNT(*) AS count
        FROM database_records AS r
        LEFT JOIN database_collections AS c
          ON c.id = r.collection_id
         AND c.user_id = r.user_id
         AND c.project_id = r.project_id
        WHERE r.user_id = ?
          AND r.project_id = ?
          AND c.id IS NULL
      `).get(userId, projectId);

      const result = {
        shardId,
        available: true,
        complete: true,
        collectionCount: collections.length,
        recordCount: records.length,
        orphanRecordCount: Number(orphanResult.count),
        checksum: checksum(collections, records)
      };

      database.exec("COMMIT");
      transactionOpen = false;

      return result;
    } catch (error) {
      if (transactionOpen) {
        try {
          database.exec("ROLLBACK");
        } catch {
          // Preserve the original inspection error.
        }
      }

      if (
        error instanceof
        DatabaseShardMigrationStorageInspectorError
      ) {
        throw error;
      }

      throw new DatabaseShardMigrationStorageInspectorError(
        `Shard inspection failed: ${error.message}`,
        "SHARD_INSPECTION_FAILED"
      );
    }
  }

  inspectMigration({
    sourceShardId,
    destinationShardId,
    userId,
    projectId
  } = {}) {
    if (sourceShardId === destinationShardId) {
      throw new DatabaseShardMigrationStorageInspectorError(
        "Source and destination shards must be different.",
        "SAME_SHARD"
      );
    }

    const source = this.inspectShard({
      shardId: sourceShardId,
      userId,
      projectId
    });

    const destination = this.inspectShard({
      shardId: destinationShardId,
      userId,
      projectId
    });

    return {
      source,
      destination,
      crossShardAtomicSnapshot: false,
      executorQuiescenceVerified: false,
      routingStateVerified: false,
      automaticRecoveryAuthorized: false,
      recordsModified: false,
      routingChanged: false
    };
  }

  close() {
    this.closed = true;
  }
}
