
/*
 * BALABASE SQLITE STORAGE ADAPTER
 * Module: Independent Database Storage
 * Version: 1.1.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Storage provider: SQLite
 * Architecture: Independent local storage
 * Transaction integration: SQLiteTransactionAdapter
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { StorageInterface } from "./storage-interface.js";
import { SQLiteTransactionAdapter } from "./sqlite-transaction-adapter.js";
import { DatabaseTransactionManager } from "./database-transaction-manager.js";

export class SQLiteStorageAdapter extends StorageInterface {
  constructor(options = {}) {
    super();

    const databasePath =
      options.databasePath || "./data/balabase-database.sqlite";

    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new Error("A valid database path is required.");
    }

    if (databasePath !== ":memory:") {
      mkdirSync(dirname(resolve(databasePath)), {
        recursive: true
      });
    }

    this.database = new DatabaseSync(databasePath);

    this.database.exec("PRAGMA foreign_keys = ON;");
    this.database.exec("PRAGMA busy_timeout = 5000;");

    this.initialize();

    /*
     * SQLite-specific transaction commands are isolated
     * behind the transaction adapter.
     */
    this.transactionAdapter =
      new SQLiteTransactionAdapter(this.database);

    /*
     * The transaction manager controls serialization,
     * bounded lock retries, rollback and connection safety.
     */
    this.transactionManager =
      new DatabaseTransactionManager(this, {
        maxBeginRetries: options.maxBeginRetries ?? 3,
        retryDelayMs: options.retryDelayMs ?? 100
      });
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
   * TRANSACTION OPERATIONS
   */

  async runInTransaction(callback, options = {}) {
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
    return this.transactionManager.getStats();
  }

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
      throw new Error(`Stored ${label} data is corrupted.`);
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

  // COLLECTION OPERATIONS

  async listCollections(userId, projectId) {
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
  }

  async createCollection(userId, projectId, collection) {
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

    return this.getCollection(userId, projectId, id);
  }

  async getCollection(userId, projectId, collectionId) {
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
  }

  async updateCollection(
    userId,
    projectId,
    collectionId,
    updates
  ) {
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

    if (typeof name !== "string" || !name.trim()) {
      throw new Error("Invalid collection name.");
    }

    if (typeof description !== "string") {
      throw new Error("Invalid collection description.");
    }

    if (!Array.isArray(fields)) {
      throw new Error("Collection fields must be an array.");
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

    return this.getCollection(userId, projectId, collectionId);
  }

  async deleteCollection(userId, projectId, collectionId) {
    const result = this.database.prepare(`
      DELETE FROM database_collections
      WHERE id = ?
        AND user_id = ?
        AND project_id = ?
    `).run(collectionId, userId, projectId);

    return {
      success: Number(result.changes) > 0
    };
  }

  // RECORD OPERATIONS

  async listRecords(
    userId,
    projectId,
    collectionId,
    options = {}
  ) {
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
    `).all(userId, projectId, collectionId);

    return rows.map(row => this.mapRecord(row));
  }

  async createRecord(userId, projectId, collectionId, record) {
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
  }

  async getRecord(userId, projectId, collectionId, recordId) {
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
    `).get(recordId, userId, projectId, collectionId);

    return this.mapRecord(row);
  }

  async updateRecord(
    userId,
    projectId,
    collectionId,
    recordId,
    updates
  ) {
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
  }

  async deleteRecord(userId, projectId, collectionId, recordId) {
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
    `).run(recordId, userId, projectId, collectionId);

    return {
      success: Number(result.changes) > 0
    };
  }

  // CONNECTION

  async checkConnection() {
    try {
      this.database.prepare("SELECT 1").get();

      const transactionConnection =
        this.transactionAdapter.checkConnection();

      if (!transactionConnection.connected) {
        return {
          connected: false,
          provider: "BalaBase SQLite",
          version: "1.1.0",
          transactionReady: false
        };
      }

      return {
        connected: true,
        provider: "BalaBase SQLite",
        version: "1.1.0",
        transactionReady: true
      };
    } catch {
      return {
        connected: false,
        provider: "BalaBase SQLite",
        version: "1.1.0",
        transactionReady: false
      };
    }
  }

  close() {
    this.database.close();
  }
}
