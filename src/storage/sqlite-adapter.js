
/*
 * BALABASE SQLITE STORAGE ADAPTER
 * Module: Independent Database Storage
 * Version: 1.5.0
 *
 * Features:
 * - Independent SQLite storage
 * - Coordinated standalone writes
 * - Serialized standalone reads
 * - Reuse of active transaction contexts
 * - Shared read/write operation queue
 * - Connection lifecycle protection
 * - Verified SQLite durability configuration
 * - Safe initialization failure handling
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { StorageInterface } from "./storage-interface.js";
import { SQLiteTransactionAdapter } from "./sqlite-transaction-adapter.js";
import { DatabaseTransactionManager } from "./database-transaction-manager.js";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";

import {
  configureSQLiteDurability
} from "./sqlite-durability-policy.js";

import {
  verifySQLiteDurability
} from "./sqlite-durability-verifier.js";

export class SQLiteStorageAdapter extends StorageInterface {
  constructor(options = {}) {
    super();

    this.closed = false;
    this.database = null;
    this.transactionAdapter = null;
    this.transactionManager = null;

    const databasePath =
      options.databasePath || "./data/balabase-database.sqlite";

    if (
      typeof databasePath !== "string" ||
      !databasePath.trim()
    ) {
      throw new Error("A valid database path is required.");
    }

    if (databasePath !== ":memory:") {
      mkdirSync(dirname(resolve(databasePath)), {
        recursive: true
      });
    }

    this.database = new DatabaseSync(databasePath);

    const durabilityOptions = {
      journalMode: options.journalMode ?? "DELETE",
      synchronous: options.synchronous ?? "FULL",
      busyTimeout: options.busyTimeout ?? 5000,
      foreignKeys: options.foreignKeys ?? true
    };

    try {
      this.durabilityConfiguration =
        configureSQLiteDurability(
          this.database,
          durabilityOptions
        );

      this.durabilityVerification =
        verifySQLiteDurability(
          this.database,
          this.durabilityConfiguration.requested
        );

      if (!this.durabilityVerification.valid) {
        throw new Error(
          "SQLite durability verification failed: " +
          JSON.stringify(
            this.durabilityVerification.failures
          )
        );
      }

      this.initialize();
      this.committedWriteWatermark =
        new SQLiteCommittedWriteWatermark(this.database);

      this.transactionAdapter =
        new SQLiteTransactionAdapter(this.database);

      this.transactionManager =
        new DatabaseTransactionManager(this, {
          maxBeginRetries: options.maxBeginRetries ?? 3,
          retryDelayMs: options.retryDelayMs ?? 100
        });
    } catch (error) {
      try {
        if (this.database) {
          this.database.close();
        }
      } catch {
        // Preserve the original initialization error.
      }

      this.closed = true;

      throw error;
    }
  }

  initialize() {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS database_collections (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        description TEXT NOT NULL DEFAULT '',
        fields_json TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        database_version TEXT NOT NULL DEFAULT '1.0.0',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, project_id, name)
      );

      CREATE INDEX IF NOT EXISTS
        idx_collections_project
      ON database_collections(user_id, project_id);

      CREATE TABLE IF NOT EXISTS database_records (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(collection_id)
          REFERENCES database_collections(id)
          ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS
        idx_records_collection
      ON database_records(
        user_id,
        project_id,
        collection_id
      );
    `);
  }

  /*
   * COMMITTED-WRITE RECOVERY WATERMARK
   */

  async recordCommittedWrite({ transactionId }) {
    this.assertOpen();
    return this.committedWriteWatermark.recordCommittedWrite({
      transactionId
    });
  }

  async getCommittedWriteWatermark() {
    this.assertOpen();
    return this.runReadOperation(() =>
      this.committedWriteWatermark.read()
    );
  }

  /*
   * TRANSACTION OPERATIONS
   */

  async runInTransaction(callback, options = {}) {
    this.assertOpen();

    if (typeof callback !== "function") {
      throw new Error(
        "Transaction callback must be a function."
      );
    }

    return this.transactionManager.runTransaction(
      callback,
      options
    );
  }

  getTransactionStats() {
    this.assertOpen();

    return this.transactionManager.getStats();
  }

  /*
   * CONNECTION LIFECYCLE
   */

  assertOpen() {
    if (this.closed) {
      throw new Error(
        "The SQLite database connection is closed."
      );
    }
  }

  /*
   * WRITE COORDINATION
   */

  async runWriteOperation(callback) {
    this.assertOpen();

    if (typeof callback !== "function") {
      throw new TypeError(
        "A write operation callback is required."
      );
    }

    this.transactionManager.assertAvailable();

    if (this.transactionManager.isInTransaction()) {
      return callback();
    }

    const transaction =
      await this.transactionManager.runTransaction(
        callback
      );

    return transaction.result;
  }

  /*
   * READ COORDINATION
   */

  async runReadOperation(callback) {
    this.assertOpen();

    if (typeof callback !== "function") {
      throw new TypeError(
        "A read operation callback is required."
      );
    }

    return this.transactionManager.runReadOperation(
      callback
    );
  }

  /*
   * VALIDATION
   */

  validateId(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 128 ||
      value.includes("/")
    ) {
      throw new Error(`Invalid ${label}.`);
    }

    return value.trim();
  }

  validateData(data) {
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      throw new Error("Record data must be an object.");
    }

    const forbidden = [
      "__proto__",
      "prototype",
      "constructor",
      "id",
      "createdAt",
      "updatedAt"
    ];

    for (const key of Object.keys(data)) {
      if (forbidden.includes(key)) {
        throw new Error(`Reserved record field: ${key}`);
      }
    }

    return JSON.stringify(data);
  }

  parseJSON(value, label) {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(
        `Stored ${label} data is corrupted.`
      );
    }
  }

  mapCollection(row) {
    if (!row) return null;

    return {
      id: row.id,
      name: row.name,
      description: row.description,
      fields: this.parseJSON(row.fields_json, "collection"),
      schemaVersion: row.schema_version,
      databaseVersion: row.database_version,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  mapRecord(row) {
    if (!row) return null;

    const data = this.parseJSON(row.data_json, "record");

    return {
      id: row.id,
      ...data,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  /*
   * COLLECTION READ OPERATIONS
   */

  async listCollections(userId, projectId) {
    return this.runReadOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");

      const rows = this.database.prepare(`
        SELECT *
        FROM database_collections
        WHERE user_id = ?
          AND project_id = ?
        ORDER BY created_at ASC
      `).all(userId, projectId);

      return rows.map(row => this.mapCollection(row));
    });
  }

  async getCollection(userId, projectId, collectionId) {
    return this.runReadOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");

      const row = this.database.prepare(`
        SELECT *
        FROM database_collections
        WHERE id = ?
          AND user_id = ?
          AND project_id = ?
      `).get(collectionId, userId, projectId);

      return this.mapCollection(row);
    });
  }

  /*
   * COLLECTION WRITE OPERATIONS
   */

  async createCollection(userId, projectId, collection) {
    return this.runWriteOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");

      if (
        !collection ||
        typeof collection !== "object" ||
        Array.isArray(collection)
      ) {
        throw new Error("Collection data is required.");
      }

      if (
        typeof collection.name !== "string" ||
        !collection.name.trim()
      ) {
        throw new Error("Collection name is required.");
      }

      const id = randomUUID();
      const now = new Date().toISOString();

      const fields = Array.isArray(collection.fields)
        ? collection.fields
        : [];

      this.database.prepare(`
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
      `).run(
        id,
        userId,
        projectId,
        collection.name.trim(),
        collection.description || "",
        JSON.stringify(fields),
        collection.schemaVersion || 1,
        collection.databaseVersion || "1.0.0",
        now,
        now
      );

      return this.getCollection(
        userId,
        projectId,
        id
      );
    });
  }

  async updateCollection(
    userId,
    projectId,
    collectionId,
    updates
  ) {
    return this.runWriteOperation(async () => {
      const existing = await this.getCollection(
        userId,
        projectId,
        collectionId
      );

      if (!existing) {
        throw new Error("Collection does not exist.");
      }

      if (
        !updates ||
        typeof updates !== "object" ||
        Array.isArray(updates)
      ) {
        throw new Error("Invalid collection updates.");
      }

      const name = updates.name === undefined
        ? existing.name
        : updates.name;

      const description = updates.description === undefined
        ? existing.description
        : updates.description;

      const fields = updates.fields === undefined
        ? existing.fields
        : updates.fields;

      if (
        typeof name !== "string" ||
        !name.trim()
      ) {
        throw new Error("Invalid collection name.");
      }

      if (typeof description !== "string") {
        throw new Error(
          "Invalid collection description."
        );
      }

      if (!Array.isArray(fields)) {
        throw new Error(
          "Collection fields must be an array."
        );
      }

      const now = new Date().toISOString();

      this.database.prepare(`
        UPDATE database_collections
        SET name = ?,
            description = ?,
            fields_json = ?,
            updated_at = ?
        WHERE id = ?
          AND user_id = ?
          AND project_id = ?
      `).run(
        name.trim(),
        description,
        JSON.stringify(fields),
        now,
        collectionId,
        userId,
        projectId
      );

      return this.getCollection(
        userId,
        projectId,
        collectionId
      );
    });
  }

  async deleteCollection(
    userId,
    projectId,
    collectionId
  ) {
    return this.runWriteOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");

      const result = this.database.prepare(`
        DELETE FROM database_collections
        WHERE id = ?
          AND user_id = ?
          AND project_id = ?
      `).run(
        collectionId,
        userId,
        projectId
      );

      return {
        success: Number(result.changes) > 0
      };
    });
  }

  /*
   * RECORD READ OPERATIONS
   */

  async listRecords(
    userId,
    projectId,
    collectionId,
    options = {}
  ) {
    return this.runReadOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");

      const collection = await this.getCollection(
        userId,
        projectId,
        collectionId
      );

      if (!collection) {
        throw new Error("Collection does not exist.");
      }

      const rows = this.database.prepare(`
        SELECT *
        FROM database_records
        WHERE user_id = ?
          AND project_id = ?
          AND collection_id = ?
        ORDER BY created_at ASC
      `).all(
        userId,
        projectId,
        collectionId
      );

      return rows.map(row => this.mapRecord(row));
    });
  }

  async getRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    return this.runReadOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");
      this.validateId(recordId, "Record ID");

      const row = this.database.prepare(`
        SELECT *
        FROM database_records
        WHERE id = ?
          AND user_id = ?
          AND project_id = ?
          AND collection_id = ?
      `).get(
        recordId,
        userId,
        projectId,
        collectionId
      );

      return this.mapRecord(row);
    });
  }

  /*
   * RECORD WRITE OPERATIONS
   */

  async createRecord(
    userId,
    projectId,
    collectionId,
    record
  ) {
    return this.runWriteOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");

      const collection = await this.getCollection(
        userId,
        projectId,
        collectionId
      );

      if (!collection) {
        throw new Error("Collection does not exist.");
      }

      const dataJSON = this.validateData(record);
      const id = randomUUID();
      const now = new Date().toISOString();

      this.database.prepare(`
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
      `).run(
        id,
        collectionId,
        userId,
        projectId,
        dataJSON,
        now,
        now
      );

      return this.getRecord(
        userId,
        projectId,
        collectionId,
        id
      );
    });
  }

  async updateRecord(
    userId,
    projectId,
    collectionId,
    recordId,
    updates
  ) {
    return this.runWriteOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");
      this.validateId(recordId, "Record ID");

      const existing = await this.getRecord(
        userId,
        projectId,
        collectionId,
        recordId
      );

      if (!existing) {
        throw new Error("Record does not exist.");
      }

      const dataJSON = this.validateData(updates);
      const now = new Date().toISOString();

      this.database.prepare(`
        UPDATE database_records
        SET data_json = ?,
            updated_at = ?
        WHERE id = ?
          AND user_id = ?
          AND project_id = ?
          AND collection_id = ?
      `).run(
        dataJSON,
        now,
        recordId,
        userId,
        projectId,
        collectionId
      );

      return this.getRecord(
        userId,
        projectId,
        collectionId,
        recordId
      );
    });
  }

  async deleteRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    return this.runWriteOperation(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");
      this.validateId(recordId, "Record ID");

      const result = this.database.prepare(`
        DELETE FROM database_records
        WHERE id = ?
          AND user_id = ?
          AND project_id = ?
          AND collection_id = ?
      `).run(
        recordId,
        userId,
        projectId,
        collectionId
      );

      return {
        success: Number(result.changes) > 0
      };
    });
  }

  /*
   * CONNECTION HEALTH
   */

  async checkConnection() {
    if (this.closed) {
      return {
        connected: false,
        provider: "BalaBase SQLite",
        version: "1.5.0",
        transactionReady: false,
        durabilityReady: false
      };
    }

    try {
      this.database.prepare("SELECT 1").get();

      const transactionConnection =
        this.transactionAdapter.checkConnection();

      if (!transactionConnection.connected) {
        return {
          connected: false,
          provider: "BalaBase SQLite",
          version: "1.5.0",
          transactionReady: false,
          durabilityReady: false
        };
      }

      const durability =
        verifySQLiteDurability(
          this.database,
          this.durabilityConfiguration.requested
        );

      return {
        connected: true,
        provider: "BalaBase SQLite",
        version: "1.5.0",
        transactionReady:
          this.transactionManager.isAvailable(),
        durabilityReady: durability.valid,
        durability
      };
    } catch (error) {
      return {
        connected: false,
        provider: "BalaBase SQLite",
        version: "1.5.0",
        transactionReady: false,
        durabilityReady: false,
        error: error.message
      };
    }
  }

  /*
   * CONNECTION CLOSE
   */

  close() {
    if (this.closed) {
      return;
    }

    const stats = this.transactionManager.getStats();

    if (stats.pendingOperations > 0) {
      throw new Error(
        "Cannot close SQLite while database operations are pending."
      );
    }

    this.database.close();
    this.closed = true;
  }
}
