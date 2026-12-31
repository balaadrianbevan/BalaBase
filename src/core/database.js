
/*
 * BALABASE DATABASE ENGINE
 * Module: Core Database Service
 * Version: 2.1.0
 * Updated: 17 December 2026
 *
 * Adds transaction-controlled database writes.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  createCollectionSchema,
  validateRecordData
} from "./schema.js";

import {
  executeQuery
} from "./queries.js";

import {
  DatabaseWriteCoordinator
} from "../storage/database-write-coordinator.js";

import { StorageInterface } from "../storage/storage-interface.js";

export class BalaBaseDatabase {
  constructor(storage, options = {}) {
    if (!storage) {
      throw new Error("A storage adapter is required.");
    }

    this.storage = storage;

    if (options.writeCoordinator !== undefined) {
      if (
        !options.writeCoordinator ||
        typeof options.writeCoordinator.runTransaction !== "function" ||
        typeof options.writeCoordinator.getStats !== "function"
      ) {
        throw new TypeError(
          "A valid database write coordinator is required."
        );
      }

      this.writeCoordinator = options.writeCoordinator;
    } else if (
      storage.database &&
      typeof storage.database.exec === "function"
    ) {
      this.writeCoordinator =
        new DatabaseWriteCoordinator(
          storage,
          options.writeConcurrency || {}
        );
    } else {
      // Provider-native transactions are preferred for non-SQLite adapters.
      // The abstract StorageInterface method is intentionally not treated as
      // transaction support, preserving compatibility with legacy providers.
      this.writeCoordinator = null;
      this.providerTransaction =
        typeof storage.runInTransaction === "function" &&
        storage.runInTransaction !== StorageInterface.prototype.runInTransaction
          ? storage.runInTransaction.bind(storage)
          : null;
    }
  }

  async runWriteTransaction(callback) {
    if (typeof callback !== "function") {
      throw new TypeError(
        "A database write callback is required."
      );
    }

    if (!this.writeCoordinator) {
      return this.providerTransaction
        ? this.providerTransaction(callback)
        : callback();
    }

    const transaction =
      await this.writeCoordinator.runTransaction(
        callback
      );

    return transaction.result;
  }

  getCommittedWriteWatermark() {
    if (typeof this.storage.getCommittedWriteWatermark !== "function") return null;
    const watermark = this.storage.getCommittedWriteWatermark();
    return {
      sequence: watermark.sequence,
      committedAt: watermark.committedAt
    };
  }

  getWriteTransactionStats() {
    if (!this.writeCoordinator) {
      return null;
    }

    return this.writeCoordinator.getStats();
  }

  // IDENTIFIER VALIDATION

  validateId(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.includes("/")
    ) {
      throw new Error(`Invalid ${label}.`);
    }
  }

  // COLLECTION MANAGEMENT

  async createCollection(userId, projectId, details) {
    return this.runWriteTransaction(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");

      if (
        !details ||
        typeof details !== "object" ||
        Array.isArray(details)
      ) {
        throw new Error("Collection details are required.");
      }

      if (
        typeof details.name !== "string" ||
        !details.name.trim()
      ) {
        throw new Error("Collection name is required.");
      }

      const schema = createCollectionSchema(
        details.fields || []
      );

      const existing = await this.storage.listCollections(
        userId,
        projectId
      );

      const duplicate = existing.some(item =>
        typeof item.name === "string" &&
        item.name.toLowerCase() ===
          details.name.trim().toLowerCase()
      );

      if (duplicate) {
        throw new Error(
          "A collection with this name already exists."
        );
      }

      return this.storage.createCollection(
        userId,
        projectId,
        {
          name: details.name.trim(),
          description:
            typeof details.description === "string"
              ? details.description.trim()
              : "",
          fields: schema.fields,
          schemaVersion: schema.schemaVersion,
          databaseVersion: schema.databaseVersion
        }
      );
    });
  }

  async listCollections(userId, projectId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");

    return this.storage.listCollections(
      userId,
      projectId
    );
  }

  async getCollection(userId, projectId, collectionId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");

    return this.storage.getCollection(
      userId,
      projectId,
      collectionId
    );
  }

  async deleteCollection(userId, projectId, collectionId) {
    return this.runWriteTransaction(async () => {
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

      return this.storage.deleteCollection(
        userId,
        projectId,
        collectionId
      );
    });
  }

  // RECORD VALIDATION

  validateRecord(collection, data) {
    const result = validateRecordData(
      {
        fields: collection.fields || []
      },
      data
    );

    if (!result.valid) {
      throw new Error(result.errors.join("; "));
    }

    return true;
  }

  // RECORD MANAGEMENT

  async createRecord(
    userId,
    projectId,
    collectionId,
    data
  ) {
    return this.runWriteTransaction(async () => {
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

      this.validateRecord(collection, data);

      return this.storage.createRecord(
        userId,
        projectId,
        collectionId,
        data
      );
    });
  }

  async listRecords(
    userId,
    projectId,
    collectionId,
    options = {}
  ) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");

    if (
      !options ||
      typeof options !== "object" ||
      Array.isArray(options)
    ) {
      throw new Error("Invalid query options.");
    }

    const collection = await this.getCollection(
      userId,
      projectId,
      collectionId
    );

    if (!collection) {
      throw new Error("Collection does not exist.");
    }

    const records = await this.storage.listRecords(
      userId,
      projectId,
      collectionId
    );

    return executeQuery(records, options);
  }

  async getRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");
    this.validateId(collectionId, "Collection ID");
    this.validateId(recordId, "Record ID");

    return this.storage.getRecord(
      userId,
      projectId,
      collectionId,
      recordId
    );
  }

  async updateRecord(
    userId,
    projectId,
    collectionId,
    recordId,
    data
  ) {
    return this.runWriteTransaction(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");
      this.validateId(recordId, "Record ID");

      const collection = await this.getCollection(
        userId,
        projectId,
        collectionId
      );

      if (!collection) {
        throw new Error("Collection does not exist.");
      }

      const existing = await this.storage.getRecord(
        userId,
        projectId,
        collectionId,
        recordId
      );

      if (!existing) {
        throw new Error("Record does not exist.");
      }

      this.validateRecord(collection, data);

      return this.storage.updateRecord(
        userId,
        projectId,
        collectionId,
        recordId,
        data
      );
    });
  }

  async deleteRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    return this.runWriteTransaction(async () => {
      this.validateId(userId, "User ID");
      this.validateId(projectId, "Project ID");
      this.validateId(collectionId, "Collection ID");
      this.validateId(recordId, "Record ID");

      return this.storage.deleteRecord(
        userId,
        projectId,
        collectionId,
        recordId
      );
    });
  }

  // DATABASE CONNECTION

  async checkConnection() {
    return this.storage.checkConnection();
  }
}
