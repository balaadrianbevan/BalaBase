
/*
 * BALABASE STORAGE INTERFACE
 * Module: Storage Provider Contract
 * Version: 1.1.0
 * Updated: 18 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Defines the standard operations required
 * by every BalaBase storage provider.
 */

export class StorageInterface {
  constructor() {
    if (new.target === StorageInterface) {
      throw new Error(
        "StorageInterface cannot be instantiated directly."
      );
    }
  }

  // COLLECTION OPERATIONS

  async listCollections(userId, projectId) {
    throw new Error("listCollections() must be implemented.");
  }

  async createCollection(userId, projectId, collection) {
    throw new Error("createCollection() must be implemented.");
  }

  async getCollection(userId, projectId, collectionId) {
    throw new Error("getCollection() must be implemented.");
  }

  async updateCollection(
    userId,
    projectId,
    collectionId,
    updates
  ) {
    throw new Error("updateCollection() must be implemented.");
  }

  async deleteCollection(userId, projectId, collectionId) {
    throw new Error("deleteCollection() must be implemented.");
  }

  // RECORD OPERATIONS

  async listRecords(
    userId,
    projectId,
    collectionId,
    options = {}
  ) {
    throw new Error("listRecords() must be implemented.");
  }

  async createRecord(
    userId,
    projectId,
    collectionId,
    record
  ) {
    throw new Error("createRecord() must be implemented.");
  }

  async getRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    throw new Error("getRecord() must be implemented.");
  }

  async updateRecord(
    userId,
    projectId,
    collectionId,
    recordId,
    updates
  ) {
    throw new Error("updateRecord() must be implemented.");
  }

  async deleteRecord(
    userId,
    projectId,
    collectionId,
    recordId
  ) {
    throw new Error("deleteRecord() must be implemented.");
  }

  // TRANSACTION OPERATIONS

  async runInTransaction(callback, options = {}) {
    throw new Error(
      "runInTransaction() must be implemented by transaction-capable providers."
    );
  }

  // CONNECTION

  async checkConnection() {
    throw new Error("checkConnection() must be implemented.");
  }
}
