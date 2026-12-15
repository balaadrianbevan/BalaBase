
/*
 * BALABASE STORAGE INTERFACE
 * Created: 15 December 2026
 * Copyright (c) 2026 BALABASE
 *
 * Purpose:
 * Defines the standard storage operations
 * required by the BalaBase Database Engine.
 *
 * This interface is independent of Firebase.
 */

export class StorageInterface {
  constructor() {
    if (new.target === StorageInterface) {
      throw new Error(
        "StorageInterface cannot be used directly. Implement it in a storage adapter."
      );
    }
  }

  // COLLECTION OPERATIONS

  async listCollections(projectId) {
    throw new Error("listCollections() is not implemented.");
  }

  async createCollection(projectId, collection) {
    throw new Error("createCollection() is not implemented.");
  }

  async getCollection(projectId, collectionId) {
    throw new Error("getCollection() is not implemented.");
  }

  async updateCollection(projectId, collectionId, updates) {
    throw new Error("updateCollection() is not implemented.");
  }

  async deleteCollection(projectId, collectionId) {
    throw new Error("deleteCollection() is not implemented.");
  }

  // RECORD OPERATIONS

  async listRecords(projectId, collectionId, query = {}) {
    throw new Error("listRecords() is not implemented.");
  }

  async createRecord(projectId, collectionId, record) {
    throw new Error("createRecord() is not implemented.");
  }

  async getRecord(projectId, collectionId, recordId) {
    throw new Error("getRecord() is not implemented.");
  }

  async updateRecord(
    projectId,
    collectionId,
    recordId,
    updates
  ) {
    throw new Error("updateRecord() is not implemented.");
  }

  async deleteRecord(projectId, collectionId, recordId) {
    throw new Error("deleteRecord() is not implemented.");
  }

  // STORAGE HEALTH

  async checkConnection() {
    throw new Error("checkConnection() is not implemented.");
  }
}
