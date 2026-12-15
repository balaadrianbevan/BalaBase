
/*
 * BALABASE DATABASE ENGINE
 * Created: 15 December 2026
 * Copyright (c) 2026 BALABASE
 *
 * Core database service.
 * Independent of any specific storage provider.
 */

import {
  createCollectionSchema,
  validateRecordData
} from "./schema.js";

export class BalaBaseDatabase {
  constructor(storage) {
    if (!storage) {
      throw new Error("A storage adapter is required.");
    }

    this.storage = storage;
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
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");

    if (!details || typeof details !== "object") {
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

    const duplicate = existing.some(
      item =>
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
        description: details.description || "",
        fields: schema.fields,
        schemaVersion: schema.version || 1
      }
    );
  }

  async listCollections(userId, projectId) {
    return this.storage.listCollections(
      userId,
      projectId
    );
  }

  async getCollection(userId, projectId, collectionId) {
    return this.storage.getCollection(
      userId,
      projectId,
      collectionId
    );
  }

  async deleteCollection(userId, projectId, collectionId) {
    return this.storage.deleteCollection(
      userId,
      projectId,
      collectionId
    );
  }

  // RECORD MANAGEMENT

  async createRecord(
    userId,
    projectId,
    collectionId,
    data
  ) {
    const collection = await this.getCollection(
      userId,
      projectId,
      collectionId
    );

    if (!collection) {
      throw new Error("Collection does not exist.");
    }

    const validation = validateRecordData(
      { fields: collection.fields || [] },
      data
    );

    if (!validation.valid) {
      throw new Error(validation.errors.join("; "));
    }

    return this.storage.createRecord(
      userId,
      projectId,
      collectionId,
      data
    );
  }

  async listRecords(
    userId,
    projectId,
    collectionId,
    options = {}
  ) {
    const collection = await this.getCollection(
      userId,
      projectId,
      collectionId
    );

    if (!collection) {
      throw new Error("Collection does not exist.");
    }

    return this.storage.listRecords(
      userId,
      projectId,
      collectionId,
      options
    );
  }

  async getRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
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
    const collection = await this.getCollection(
      userId,
      projectId,
      collectionId
    );

    if (!collection) {
      throw new Error("Collection does not exist.");
    }

    const validation = validateRecordData(
      { fields: collection.fields || [] },
      data
    );

    if (!validation.valid) {
      throw new Error(validation.errors.join("; "));
    }

    return this.storage.updateRecord(
      userId,
      projectId,
      collectionId,
      recordId,
      data
    );
  }

  async deleteRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    return this.storage.deleteRecord(
      userId,
      projectId,
      collectionId,
      recordId
    );
  }

  // CONNECTION STATUS

  async checkConnection() {
    return this.storage.checkConnection();
  }
}
