/*
 * BALABASE POSTGRESQL STORAGE ADAPTER
 * Version: 1.0.0
 *
 * Provider-neutral collection and record persistence using an
 * injected node-postgres Pool. The adapter never reads credentials.
 * Transactions are bound to one checked-out client using
 * AsyncLocalStorage so concurrent requests cannot share transactions.
 *
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { StorageInterface } from "./storage-interface.js";

const transactionContext = new AsyncLocalStorage();

const ALLOWED_ISOLATION_LEVELS = new Set([
  "READ COMMITTED",
  "REPEATABLE READ",
  "SERIALIZABLE"
]);

export class PostgresStorageAdapterError extends Error {
  constructor(message, code = "POSTGRES_STORAGE_ERROR") {
    super(message);
    this.name = "PostgresStorageAdapterError";
    this.code = code;
  }
}

function parseJson(value, label) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new PostgresStorageAdapterError(
      `Stored ${label} data is corrupted.`,
      "CORRUPT_STORED_JSON"
    );
  }
}

export class PostgresStorageAdapter extends StorageInterface {
  constructor(options = {}) {
    super();

    if (
      !options.pool ||
      typeof options.pool.query !== "function" ||
      typeof options.pool.connect !== "function" ||
      typeof options.pool.end !== "function"
    ) {
      throw new TypeError(
        "A compatible PostgreSQL connection pool is required."
      );
    }

    const schemaName = options.schemaName || "balabase";

    if (
      typeof schemaName !== "string" ||
      !/^[a-z][a-z0-9_]{0,62}$/.test(schemaName)
    ) {
      throw new TypeError("A valid PostgreSQL schema name is required.");
    }

    this.pool = options.pool;
    this.schemaName = schemaName;
    this.closed = false;
    this.schemaReady = null;
    this.providerName = "BalaBase PostgreSQL";
    this.version = "1.0.0";
  }

  assertOpen() {
    if (this.closed) {
      throw new PostgresStorageAdapterError(
        "The PostgreSQL storage pool is closed.",
        "PROVIDER_CLOSED"
      );
    }
  }

  get schemaSql() {
    return `"${this.schemaName}"`;
  }

  validateId(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 128 ||
      value.includes("/")
    ) {
      throw new PostgresStorageAdapterError(
        `Invalid ${label}.`,
        "INVALID_IDENTIFIER"
      );
    }

    return value.trim();
  }

  validateData(data) {
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      throw new PostgresStorageAdapterError(
        "Record data must be an object.",
        "INVALID_RECORD_DATA"
      );
    }

    for (const key of Object.keys(data)) {
      if ([
        "__proto__",
        "prototype",
        "constructor",
        "id",
        "createdAt",
        "updatedAt"
      ].includes(key)) {
        throw new PostgresStorageAdapterError(
          `Reserved record field: ${key}`,
          "RESERVED_RECORD_FIELD"
        );
      }
    }

    try {
      return JSON.stringify(data);
    } catch {
      throw new PostgresStorageAdapterError(
        "Record data must be JSON serializable.",
        "INVALID_RECORD_DATA"
      );
    }
  }

  async ensureReady() {
    this.assertOpen();

    if (!this.schemaReady) {
      this.schemaReady = this.initializeSchema().catch(error => {
        // A transient connection or DDL failure must not permanently
        // poison readiness; the next health check may retry safely.
        this.schemaReady = null;
        throw error;
      });
    }

    return this.schemaReady;
  }

  async initializeSchema() {
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${this.schemaSql}`);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schemaSql}."database_collections" (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        fields_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        schema_version INTEGER NOT NULL DEFAULT 1,
        database_version TEXT NOT NULL DEFAULT '1.0.0',
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT uq_database_collections_tenant_identity
          UNIQUE (id, user_id, project_id)
      )
    `);

    await this.pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS
        idx_database_collections_tenant_name
      ON ${this.schemaSql}."database_collections" (
        user_id,
        project_id,
        LOWER(name)
      )
    `);

    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS
        idx_database_collections_project
      ON ${this.schemaSql}."database_collections"(user_id, project_id)
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schemaSql}."database_records" (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        data_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT fk_database_records_tenant_collection
          FOREIGN KEY (collection_id, user_id, project_id)
          REFERENCES ${this.schemaSql}."database_collections"(
            id, user_id, project_id
          )
          ON DELETE CASCADE
      )
    `);

    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS
        idx_database_records_tenant_collection
      ON ${this.schemaSql}."database_records"(
        user_id,
        project_id,
        collection_id
      )
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schemaSql}."balabase_recovery_watermark" (
        singleton_id SMALLINT PRIMARY KEY CHECK (singleton_id = 1),
        committed_sequence BIGINT NOT NULL CHECK (committed_sequence >= 0),
        last_transaction_id TEXT,
        committed_at TIMESTAMPTZ
      )
    `);
    await this.pool.query(`
      INSERT INTO ${this.schemaSql}."balabase_recovery_watermark"
        (singleton_id, committed_sequence, last_transaction_id, committed_at)
      VALUES (1, 0, NULL, NULL)
      ON CONFLICT (singleton_id) DO NOTHING
    `);
  }

  async query(text, values = []) {
    await this.ensureReady();

    const context = transactionContext.getStore();

    if (context?.adapter === this) {
      return context.client.query(text, values);
    }

    return this.pool.query(text, values);
  }

  async runWriteOperation(callback) {
    if (typeof callback !== "function") {
      throw new TypeError("A write operation callback is required.");
    }

    const active = transactionContext.getStore();

    if (active?.adapter === this) {
      active.state.hasWrites = true;
      return callback();
    }

    return this.runInTransaction(callback, { trackCommittedWrite: true });
  }

  mapCollection(row) {
    if (!row) return null;

    return {
      id: row.id,
      name: row.name,
      description: row.description,
      fields: parseJson(row.fields_json, "collection"),
      schemaVersion: row.schema_version,
      databaseVersion: row.database_version,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  mapRecord(row) {
    if (!row) return null;

    return {
      id: row.id,
      ...parseJson(row.data_json, "record"),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  async listCollections(userId, projectId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");

    const result = await this.query(`
      SELECT *
      FROM ${this.schemaSql}."database_collections"
      WHERE user_id = $1 AND project_id = $2
      ORDER BY created_at ASC
    `, [userId, projectId]);

    return result.rows.map(row => this.mapCollection(row));
  }

  async createCollection(userId, projectId, collection) {
    return this.runWriteOperation(
      () => this.createCollectionInternal(userId, projectId, collection)
    );
  }

  async createCollectionInternal(userId, projectId, collection) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");

    if (
      !collection ||
      typeof collection !== "object" ||
      Array.isArray(collection) ||
      typeof collection.name !== "string" ||
      !collection.name.trim()
    ) {
      throw new PostgresStorageAdapterError(
        "Valid collection data and name are required.",
        "INVALID_COLLECTION"
      );
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const fields = Array.isArray(collection.fields)
      ? collection.fields
      : [];

    const result = await this.query(`
      INSERT INTO ${this.schemaSql}."database_collections" (
        id, user_id, project_id, name, description,
        fields_json, schema_version, database_version,
        created_at, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $9)
      RETURNING *
    `, [
      id,
      userId,
      projectId,
      collection.name.trim(),
      typeof collection.description === "string"
        ? collection.description
        : "",
      JSON.stringify(fields),
      collection.schemaVersion || 1,
      collection.databaseVersion || "1.0.0",
      now
    ]);

    return this.mapCollection(result.rows[0]);
  }

  async getCollection(userId, projectId, collectionId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");

    const result = await this.query(`
      SELECT *
      FROM ${this.schemaSql}."database_collections"
      WHERE id = $1 AND user_id = $2 AND project_id = $3
    `, [collectionId, userId, projectId]);

    return this.mapCollection(result.rows[0]);
  }

  async updateCollection(userId, projectId, collectionId, updates) {
    return this.runWriteOperation(
      () => this.updateCollectionInternal(userId, projectId, collectionId, updates)
    );
  }

  async updateCollectionInternal(userId, projectId, collectionId, updates) {
    const existing = await this.getCollection(
      userId,
      projectId,
      collectionId
    );

    if (!existing) {
      throw new PostgresStorageAdapterError(
        "Collection does not exist.",
        "COLLECTION_NOT_FOUND"
      );
    }

    if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
      throw new PostgresStorageAdapterError(
        "Invalid collection updates.",
        "INVALID_COLLECTION_UPDATES"
      );
    }

    const name = updates.name === undefined ? existing.name : updates.name;
    const description = updates.description === undefined
      ? existing.description
      : updates.description;
    const fields = updates.fields === undefined
      ? existing.fields
      : updates.fields;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof description !== "string" ||
      !Array.isArray(fields)
    ) {
      throw new PostgresStorageAdapterError(
        "Invalid collection name, description, or fields.",
        "INVALID_COLLECTION_UPDATES"
      );
    }

    const result = await this.query(`
      UPDATE ${this.schemaSql}."database_collections"
      SET name = $1,
          description = $2,
          fields_json = $3::jsonb,
          updated_at = $4
      WHERE id = $5 AND user_id = $6 AND project_id = $7
      RETURNING *
    `, [
      name.trim(),
      description,
      JSON.stringify(fields),
      new Date().toISOString(),
      collectionId,
      userId,
      projectId
    ]);

    return this.mapCollection(result.rows[0]);
  }

  async deleteCollection(userId, projectId, collectionId) {
    return this.runWriteOperation(
      () => this.deleteCollectionInternal(userId, projectId, collectionId)
    );
  }

  async deleteCollectionInternal(userId, projectId, collectionId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");

    const result = await this.query(`
      DELETE FROM ${this.schemaSql}."database_collections"
      WHERE id = $1 AND user_id = $2 AND project_id = $3
      RETURNING id
    `, [collectionId, userId, projectId]);

    return { success: result.rowCount === 1 };
  }

  async listRecords(userId, projectId, collectionId, options = {}) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");

    const collection = await this.getCollection(
      userId,
      projectId,
      collectionId
    );

    if (!collection) {
      throw new PostgresStorageAdapterError(
        "Collection does not exist.",
        "COLLECTION_NOT_FOUND"
      );
    }

    const result = await this.query(`
      SELECT *
      FROM ${this.schemaSql}."database_records"
      WHERE user_id = $1
        AND project_id = $2
        AND collection_id = $3
      ORDER BY created_at ASC
    `, [userId, projectId, collectionId]);

    return result.rows.map(row => this.mapRecord(row));
  }

  async createRecord(userId, projectId, collectionId, data) {
    return this.runWriteOperation(
      () => this.createRecordInternal(userId, projectId, collectionId, data)
    );
  }

  async createRecordInternal(userId, projectId, collectionId, data) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");

    const collection = await this.getCollection(
      userId,
      projectId,
      collectionId
    );

    if (!collection) {
      throw new PostgresStorageAdapterError(
        "Collection does not exist.",
        "COLLECTION_NOT_FOUND"
      );
    }

    const id = randomUUID();
    const now = new Date().toISOString();

    const result = await this.query(`
      INSERT INTO ${this.schemaSql}."database_records" (
        id, collection_id, user_id, project_id,
        data_json, created_at, updated_at
      )
      VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6)
      RETURNING *
    `, [
      id,
      collectionId,
      userId,
      projectId,
      this.validateData(data),
      now
    ]);

    return this.mapRecord(result.rows[0]);
  }

  async getRecord(userId, projectId, collectionId, recordId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");
    this.validateId(recordId, "Record ID");

    const result = await this.query(`
      SELECT *
      FROM ${this.schemaSql}."database_records"
      WHERE id = $1
        AND user_id = $2
        AND project_id = $3
        AND collection_id = $4
    `, [recordId, userId, projectId, collectionId]);

    return this.mapRecord(result.rows[0]);
  }

  async updateRecord(userId, projectId, collectionId, recordId, data) {
    return this.runWriteOperation(
      () => this.updateRecordInternal(userId, projectId, collectionId, recordId, data)
    );
  }

  async updateRecordInternal(userId, projectId, collectionId, recordId, data) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");
    this.validateId(recordId, "Record ID");

    const result = await this.query(`
      UPDATE ${this.schemaSql}."database_records"
      SET data_json = $1::jsonb,
          updated_at = $2
      WHERE id = $3
        AND user_id = $4
        AND project_id = $5
        AND collection_id = $6
      RETURNING *
    `, [
      this.validateData(data),
      new Date().toISOString(),
      recordId,
      userId,
      projectId,
      collectionId
    ]);

    if (result.rowCount !== 1) {
      throw new PostgresStorageAdapterError(
        "Record does not exist.",
        "RECORD_NOT_FOUND"
      );
    }

    return this.mapRecord(result.rows[0]);
  }

  async deleteRecord(userId, projectId, collectionId, recordId) {
    return this.runWriteOperation(
      () => this.deleteRecordInternal(userId, projectId, collectionId, recordId)
    );
  }

  async deleteRecordInternal(userId, projectId, collectionId, recordId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");
    this.validateId(recordId, "Record ID");

    const result = await this.query(`
      DELETE FROM ${this.schemaSql}."database_records"
      WHERE id = $1
        AND user_id = $2
        AND project_id = $3
        AND collection_id = $4
      RETURNING id
    `, [recordId, userId, projectId, collectionId]);

    return { success: result.rowCount === 1 };
  }

  async runInTransaction(callback, options = {}) {
    if (typeof callback !== "function") {
      throw new TypeError("A transaction callback is required.");
    }

    await this.ensureReady();

    const active = transactionContext.getStore();
    if (active?.adapter === this) {
      return callback(active);
    }

    const isolationLevel =
      options.isolationLevel || "READ COMMITTED";

    if (!ALLOWED_ISOLATION_LEVELS.has(isolationLevel)) {
      throw new PostgresStorageAdapterError(
        "Unsupported transaction isolation level.",
        "INVALID_ISOLATION_LEVEL"
      );
    }

    const client = await this.pool.connect();
    const context = Object.freeze({
      adapter: this,
      client,
      transactionId: randomUUID(),
      state: { hasWrites: options.trackCommittedWrite === true }
    });

    let began = false;
    let releaseError;

    try {
      await client.query("BEGIN");
      began = true;
      await client.query(
        `SET TRANSACTION ISOLATION LEVEL ${isolationLevel}`
      );

      const result = await transactionContext.run(
        context,
        () => callback(context)
      );

      if (context.state.hasWrites) {
        const watermark = await client.query(`
          UPDATE ${this.schemaSql}."balabase_recovery_watermark"
          SET committed_sequence = committed_sequence + 1,
              last_transaction_id = $1,
              committed_at = clock_timestamp()
          WHERE singleton_id = 1
          RETURNING committed_sequence
        `, [context.transactionId]);
        if (watermark.rowCount !== 1) {
          throw new PostgresStorageAdapterError(
            "The committed-write watermark could not be advanced.",
            "COMMITTED_WRITE_WATERMARK_FAILED"
          );
        }
      }

      await client.query("COMMIT");
      began = false;

      return result;
    } catch (error) {
      if (began) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          releaseError = rollbackError;
          throw new AggregateError(
            [error, rollbackError],
            "PostgreSQL transaction and rollback both failed."
          );
        }
      } else {
        releaseError = error;
      }

      throw error;
    } finally {
      client.release(releaseError);
    }
  }

  async readCommittedWriteWatermark() {
    await this.ensureReady();
    const result = await this.query(`
      SELECT committed_sequence, last_transaction_id, committed_at
      FROM ${this.schemaSql}."balabase_recovery_watermark"
      WHERE singleton_id = 1
    `);
    const row = result.rows[0];
    if (!row) {
      throw new PostgresStorageAdapterError(
        "The committed-write watermark row is missing.",
        "COMMITTED_WRITE_WATERMARK_MISSING"
      );
    }
    const sequence = Number(row.committed_sequence);
    if (!Number.isSafeInteger(sequence) || sequence < 0) {
      throw new PostgresStorageAdapterError(
        "The committed-write watermark sequence is invalid.",
        "COMMITTED_WRITE_WATERMARK_INVALID"
      );
    }
    return Object.freeze({
      sequence,
      lastTransactionId: row.last_transaction_id ?? null,
      committedAt: row.committed_at ? new Date(row.committed_at).toISOString() : null
    });
  }

  async checkConnection() {
    if (this.closed) {
      return {
        connected: false,
        provider: this.providerName,
        version: this.version,
        transactionReady: false,
        durabilityReady: false,
        durabilitySettingsReady: false
      };
    }

    try {
      await this.ensureReady();

      const connection = await this.pool.query("SELECT 1 AS connected");
      const [fsync, synchronousCommit] = await Promise.all([
        this.pool.query("SHOW fsync"),
        this.pool.query("SHOW synchronous_commit")
      ]);

      const durabilityReady =
        String(fsync.rows[0]?.fsync).toLowerCase() === "on" &&
        String(synchronousCommit.rows[0]?.synchronous_commit)
          .toLowerCase() !== "off";

      return {
        connected: connection.rows[0]?.connected === 1,
        provider: this.providerName,
        version: this.version,
        transactionReady: true,
        // PostgreSQL settings are checked, but this cannot prove that
        // the hosting provider's underlying storage is durable.
        durabilityReady: false,
        durabilitySettingsReady: durabilityReady,
        durability: {
          fsync: fsync.rows[0]?.fsync ?? null,
          synchronousCommit:
            synchronousCommit.rows[0]?.synchronous_commit ?? null
        }
      };
    } catch (error) {
      return {
        connected: false,
        provider: this.providerName,
        version: this.version,
        transactionReady: false,
        durabilityReady: false,
        durabilitySettingsReady: false,
        error: "PostgreSQL storage is unavailable."
      };
    }
  }

  async close() {
    if (this.closed) return false;

    this.closed = true;
    await this.pool.end();

    return true;
  }
}
