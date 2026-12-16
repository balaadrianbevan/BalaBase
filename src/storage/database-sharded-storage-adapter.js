
/*
 * BALABASE DATABASE SHARDED STORAGE ADAPTER
 * Module: Multi-Shard SQLite Storage
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Architecture:
 * DatabaseShardManager + independent SQLite databases.
 */

import { resolve } from "node:path";

import { StorageInterface } from "./storage-interface.js";
import { SQLiteStorageAdapter } from "./sqlite-adapter.js";
import {
  DatabaseShardManager
} from "./database-shard-manager.js";

export class DatabaseShardedStorageAdapterError extends Error {
  constructor(message, code = "SHARDED_STORAGE_ERROR") {
    super(message);
    this.name = "DatabaseShardedStorageAdapterError";
    this.code = code;
  }
}

export class DatabaseShardedStorageAdapter extends StorageInterface {
  constructor(options = {}) {
    super();

    if (!options || typeof options !== "object") {
      throw new DatabaseShardedStorageAdapterError(
        "Valid adapter options are required.",
        "INVALID_OPTIONS"
      );
    }

    if (
      !Array.isArray(options.shards) ||
      options.shards.length === 0
    ) {
      throw new DatabaseShardedStorageAdapterError(
        "At least one database shard is required.",
        "SHARDS_REQUIRED"
      );
    }

    this.shardManager = new DatabaseShardManager({
      shards: options.shards.map(shard => ({
        id: shard.id,
        weight: shard.weight,
        enabled: shard.enabled
      }))
    });

    this.adapters = new Map();
    this.closed = false;

    const usedPaths = new Set();

    try {
      for (const shard of options.shards) {
        if (
          typeof shard.databasePath !== "string" ||
          !shard.databasePath.trim()
        ) {
          throw new DatabaseShardedStorageAdapterError(
            `A database path is required for shard ${shard.id}.`,
            "DATABASE_PATH_REQUIRED"
          );
        }

        const databasePath = shard.databasePath === ":memory:"
          ? ":memory:"
          : resolve(shard.databasePath);

        if (usedPaths.has(databasePath)) {
          throw new DatabaseShardedStorageAdapterError(
            "Each shard must use a different database path.",
            "DUPLICATE_DATABASE_PATH"
          );
        }

        usedPaths.add(databasePath);

        const adapter = new SQLiteStorageAdapter({
          databasePath
        });

        this.adapters.set(shard.id, adapter);
      }
    } catch (error) {
      for (const adapter of this.adapters.values()) {
        try {
          adapter.close();
        } catch {
          // Preserve the original initialization error.
        }
      }

      this.adapters.clear();
      throw error;
    }
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardedStorageAdapterError(
        "Sharded storage adapter is closed.",
        "ADAPTER_CLOSED"
      );
    }
  }

  getShardAdapter(userId, projectId) {
    this.ensureOpen();

    const route = this.shardManager.resolveShard({
      userId,
      projectId
    });

    const adapter = this.adapters.get(route.shardId);

    if (!adapter) {
      throw new DatabaseShardedStorageAdapterError(
        "The assigned database shard is unavailable.",
        "SHARD_ADAPTER_UNAVAILABLE"
      );
    }

    return adapter;
  }

  getShardForProject(userId, projectId) {
    this.ensureOpen();

    return this.shardManager.resolveShard({
      userId,
      projectId
    });
  }

  listCollections(userId, projectId) {
    return this.getShardAdapter(userId, projectId)
      .listCollections(userId, projectId);
  }

  createCollection(userId, projectId, collection) {
    return this.getShardAdapter(userId, projectId)
      .createCollection(userId, projectId, collection);
  }

  getCollection(userId, projectId, collectionId) {
    return this.getShardAdapter(userId, projectId)
      .getCollection(userId, projectId, collectionId);
  }

  updateCollection(
    userId,
    projectId,
    collectionId,
    updates
  ) {
    return this.getShardAdapter(userId, projectId)
      .updateCollection(
        userId,
        projectId,
        collectionId,
        updates
      );
  }

  deleteCollection(userId, projectId, collectionId) {
    return this.getShardAdapter(userId, projectId)
      .deleteCollection(
        userId,
        projectId,
        collectionId
      );
  }

  listRecords(
    userId,
    projectId,
    collectionId,
    options = {}
  ) {
    return this.getShardAdapter(userId, projectId)
      .listRecords(
        userId,
        projectId,
        collectionId,
        options
      );
  }

  createRecord(userId, projectId, collectionId, record) {
    return this.getShardAdapter(userId, projectId)
      .createRecord(
        userId,
        projectId,
        collectionId,
        record
      );
  }

  getRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    return this.getShardAdapter(userId, projectId)
      .getRecord(
        userId,
        projectId,
        collectionId,
        recordId
      );
  }

  updateRecord(
    userId,
    projectId,
    collectionId,
    recordId,
    updates
  ) {
    return this.getShardAdapter(userId, projectId)
      .updateRecord(
        userId,
        projectId,
        collectionId,
        recordId,
        updates
      );
  }

  deleteRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    return this.getShardAdapter(userId, projectId)
      .deleteRecord(
        userId,
        projectId,
        collectionId,
        recordId
      );
  }

  setShardEnabled(shardId, enabled) {
    this.ensureOpen();

    return this.shardManager.setShardEnabled(
      shardId,
      enabled
    );
  }

  updateShardWeight(shardId, weight) {
    this.ensureOpen();

    return this.shardManager.updateShardWeight(
      shardId,
      weight
    );
  }

  getShardStatus() {
    this.ensureOpen();

    return this.shardManager.getStatus();
  }

  async checkConnection() {
    this.ensureOpen();

    const results = [];

    for (const shard of this.shardManager.listShards()) {
      const adapter = this.adapters.get(shard.id);

      if (!adapter) {
        results.push({
          shardId: shard.id,
          enabled: shard.enabled,
          connected: false,
          error: "Shard adapter unavailable."
        });

        continue;
      }

      if (!shard.enabled) {
        results.push({
          shardId: shard.id,
          enabled: false,
          connected: false,
          skipped: true
        });

        continue;
      }

      try {
        const result = await adapter.checkConnection();

        results.push({
          shardId: shard.id,
          enabled: true,
          connected: result.connected === true
        });
      } catch {
        results.push({
          shardId: shard.id,
          enabled: true,
          connected: false
        });
      }
    }

    const activeResults = results.filter(
      result => result.enabled
    );

    const connected = activeResults.every(
      result => result.connected
    );

    return {
      connected,
      provider: "BalaBase Sharded SQLite",
      totalShards: results.length,
      activeShards: activeResults.length,
      healthyShards: activeResults.filter(
        result => result.connected
      ).length,
      shards: results
    };
  }

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    const errors = [];

    for (const [shardId, adapter] of this.adapters) {
      try {
        adapter.close();
      } catch (error) {
        errors.push({
          shardId,
          message: error.message
        });
      }
    }

    this.closed = true;

    if (errors.length > 0) {
      return {
        success: false,
        errors
      };
    }

    return {
      success: true,
      closedShards: this.adapters.size
    };
  }
}
