
/*
 * BALABASE FIREBASE STORAGE ADAPTER
 * Created: 15 December 2026
 * Copyright (c) 2026 BALABASE
 *
 * Storage provider: Firebase Firestore
 * Architecture: User-owned projects
 */

import { StorageInterface } from "./storage-interface.js";

export class FirebaseStorageAdapter extends StorageInterface {
  constructor(db, firestoreFunctions) {
    super();

    if (!db || !firestoreFunctions) {
      throw new Error("Firestore configuration is required.");
    }

    this.db = db;
    this.fs = firestoreFunctions;

    const required = [
      "collection",
      "doc",
      "getDocs",
      "getDoc",
      "addDoc",
      "updateDoc",
      "deleteDoc",
      "serverTimestamp",
      "query",
      "orderBy",
      "limit"
    ];

    for (const name of required) {
      if (typeof this.fs[name] !== "function") {
        throw new Error(`Missing Firestore function: ${name}`);
      }
    }
  }

  validateId(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.includes("/")
    ) {
      throw new Error(`Invalid ${label}.`);
    }
  }

  projectPath(userId, projectId) {
    this.validateId(userId, "User ID");
    this.validateId(projectId, "Project ID");

    return `users/${userId}/projects/${projectId}`;
  }

  collectionsPath(userId, projectId) {
    return `${this.projectPath(userId, projectId)}/databaseCollections`;
  }

  collectionPath(userId, projectId, collectionId) {
    this.validateId(collectionId, "Collection ID");

    return `${this.collectionsPath(userId, projectId)}/${collectionId}`;
  }

  recordsPath(userId, projectId, collectionId) {
    return `${this.collectionPath(
      userId,
      projectId,
      collectionId
    )}/records`;
  }

  // COLLECTIONS

  async listCollections(userId, projectId) {
    const ref = this.fs.collection(
      this.db,
      this.collectionsPath(userId, projectId)
    );

    const snapshot = await this.fs.getDocs(ref);

    return snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  }

  async createCollection(userId, projectId, data) {
    const ref = this.fs.collection(
      this.db,
      this.collectionsPath(userId, projectId)
    );

    const now = this.fs.serverTimestamp();

    const result = await this.fs.addDoc(ref, {
      ...data,
      createdAt: now,
      updatedAt: now
    });

    return {
      id: result.id,
      ...data
    };
  }

  async getCollection(userId, projectId, collectionId) {
    const ref = this.fs.doc(
      this.db,
      this.collectionPath(userId, projectId, collectionId)
    );

    const snapshot = await this.fs.getDoc(ref);

    if (!snapshot.exists()) return null;

    return {
      id: snapshot.id,
      ...snapshot.data()
    };
  }

  async updateCollection(
    userId,
    projectId,
    collectionId,
    updates
  ) {
    const ref = this.fs.doc(
      this.db,
      this.collectionPath(userId, projectId, collectionId)
    );

    await this.fs.updateDoc(ref, {
      ...updates,
      updatedAt: this.fs.serverTimestamp()
    });

    return this.getCollection(
      userId,
      projectId,
      collectionId
    );
  }

  async deleteCollection(userId, projectId, collectionId) {
    const records = await this.listRecords(
      userId,
      projectId,
      collectionId
    );

    for (const record of records) {
      await this.deleteRecord(
        userId,
        projectId,
        collectionId,
        record.id
      );
    }

    const ref = this.fs.doc(
      this.db,
      this.collectionPath(userId, projectId, collectionId)
    );

    await this.fs.deleteDoc(ref);

    return { success: true };
  }

  // RECORDS

  async listRecords(
    userId,
    projectId,
    collectionId,
    options = {}
  ) {
    const ref = this.fs.collection(
      this.db,
      this.recordsPath(userId, projectId, collectionId)
    );

    const constraints = [];

    if (options.orderBy) {
      constraints.push(
        this.fs.orderBy(
          options.orderBy,
          options.direction === "desc" ? "desc" : "asc"
        )
      );
    }

    if (options.limit !== undefined) {
      const amount = Number(options.limit);

      if (
        !Number.isInteger(amount) ||
        amount < 1 ||
        amount > 500
      ) {
        throw new Error("Limit must be between 1 and 500.");
      }

      constraints.push(this.fs.limit(amount));
    }

    const target = constraints.length
      ? this.fs.query(ref, ...constraints)
      : ref;

    const snapshot = await this.fs.getDocs(target);

    return snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  }

  async createRecord(userId, projectId, collectionId, data) {
    const ref = this.fs.collection(
      this.db,
      this.recordsPath(userId, projectId, collectionId)
    );

    const now = this.fs.serverTimestamp();

    const result = await this.fs.addDoc(ref, {
      ...data,
      createdAt: now,
      updatedAt: now
    });

    return {
      id: result.id,
      ...data
    };
  }

  async getRecord(userId, projectId, collectionId, recordId) {
    this.validateId(recordId, "Record ID");

    const ref = this.fs.doc(
      this.db,
      `${this.recordsPath(userId, projectId, collectionId)}/${recordId}`
    );

    const snapshot = await this.fs.getDoc(ref);

    if (!snapshot.exists()) return null;

    return {
      id: snapshot.id,
      ...snapshot.data()
    };
  }

  async updateRecord(
    userId,
    projectId,
    collectionId,
    recordId,
    updates
  ) {
    this.validateId(recordId, "Record ID");

    const ref = this.fs.doc(
      this.db,
      `${this.recordsPath(userId, projectId, collectionId)}/${recordId}`
    );

    await this.fs.updateDoc(ref, {
      ...updates,
      updatedAt: this.fs.serverTimestamp()
    });

    return this.getRecord(
      userId,
      projectId,
      collectionId,
      recordId
    );
  }

  async deleteRecord(userId, projectId, collectionId, recordId) {
    this.validateId(recordId, "Record ID");

    const ref = this.fs.doc(
      this.db,
      `${this.recordsPath(userId, projectId, collectionId)}/${recordId}`
    );

    await this.fs.deleteDoc(ref);

    return { success: true };
  }

  // CONNECTION STATUS

  async checkConnection() {
    try {
      const ref = this.fs.collection(
        this.db,
        "_balabase_connection_test"
      );

      await this.fs.getDocs(
        this.fs.query(ref, this.fs.limit(1))
      );

      return {
        connected: true,
        provider: "Firebase Firestore"
      };
    } catch (error) {
      return {
        connected: false,
        provider: "Firebase Firestore",
        error: error.message
      };
    }
  }
}
