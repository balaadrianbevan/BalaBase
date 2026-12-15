
/*
 * BALABASE FIREBASE STORAGE ADAPTER
 * Created: 15 December 2026
 * Copyright (c) 2026 BALABASE
 *
 * Purpose:
 * Implements the BalaBase StorageInterface
 * using Firebase Firestore.
 */

import { StorageInterface } from "./storage-interface.js";

export class FirebaseStorageAdapter extends StorageInterface {
  constructor(firestore, firestoreFunctions) {
    super();

    if (!firestore) {
      throw new Error("A Firestore database instance is required.");
    }

    const requiredFunctions = [
      "collection",
      "doc",
      "getDocs",
      "getDoc",
      "addDoc",
      "setDoc",
      "updateDoc",
      "deleteDoc",
      "serverTimestamp",
      "query",
      "orderBy",
      "limit"
    ];

    for (const name of requiredFunctions) {
      if (typeof firestoreFunctions?.[name] !== "function") {
        throw new Error(
          `Missing Firestore function: ${name}`
        );
      }
    }

    this.db = firestore;
    this.fs = firestoreFunctions;
  }

  // INTERNAL PATH HELPERS

  projectPath(projectId) {
    this.requireId(projectId, "Project ID");

    return `projects/${projectId}`;
  }

  collectionPath(projectId, collectionId) {
    this.requireId(collectionId, "Collection ID");

    return `${this.projectPath(projectId)}/collections/${collectionId}`;
  }

  recordsPath(projectId, collectionId) {
    return `${this.collectionPath(projectId, collectionId)}/records`;
  }

  requireId(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.includes("/")
    ) {
      throw new Error(`Invalid ${label}.`);
    }
  }

  // COLLECTION OPERATIONS

  async listCollections(projectId) {
    const ref = this.fs.collection(
      this.db,
      `${this.projectPath(projectId)}/collections`
    );

    const snapshot = await this.fs.getDocs(ref);

    return snapshot.docs.map(item => ({
      id: item.id,
      ...item.data()
    }));
  }

  async createCollection(projectId, collectionData) {
    const ref = this.fs.collection(
      this.db,
      `${this.projectPath(projectId)}/collections`
    );

    const payload = {
      ...collectionData,
      createdAt: this.fs.serverTimestamp(),
      updatedAt: this.fs.serverTimestamp()
    };

    const result = await this.fs.addDoc(ref, payload);

    return {
      id: result.id,
      ...collectionData
    };
  }

  async getCollection(projectId, collectionId) {
    const ref = this.fs.doc(
      this.db,
      this.collectionPath(projectId, collectionId)
    );

    const snapshot = await this.fs.getDoc(ref);

    if (!snapshot.exists()) {
      return null;
    }

    return {
      id: snapshot.id,
      ...snapshot.data()
    };
  }

  async updateCollection(projectId, collectionId, updates) {
    const ref = this.fs.doc(
      this.db,
      this.collectionPath(projectId, collectionId)
    );

    await this.fs.updateDoc(ref, {
      ...updates,
      updatedAt: this.fs.serverTimestamp()
    });

    return this.getCollection(projectId, collectionId);
  }

  async deleteCollection(projectId, collectionId) {
    const ref = this.fs.doc(
      this.db,
      this.collectionPath(projectId, collectionId)
    );

    // Firestore does not automatically delete subcollections.
    // Record cleanup must be handled separately.

    await this.fs.deleteDoc(ref);

    return { success: true };
  }

  // RECORD OPERATIONS

  async listRecords(projectId, collectionId, options = {}) {
    const recordsRef = this.fs.collection(
      this.db,
      this.recordsPath(projectId, collectionId)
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
        throw new Error("Record limit must be between 1 and 500.");
      }

      constraints.push(this.fs.limit(amount));
    }

    const recordsQuery = constraints.length
      ? this.fs.query(recordsRef, ...constraints)
      : recordsRef;

    const snapshot = await this.fs.getDocs(recordsQuery);

    return snapshot.docs.map(item => ({
      id: item.id,
      ...item.data()
    }));
  }

  async createRecord(projectId, collectionId, recordData) {
    const ref = this.fs.collection(
      this.db,
      this.recordsPath(projectId, collectionId)
    );

    const payload = {
      ...recordData,
      createdAt: this.fs.serverTimestamp(),
      updatedAt: this.fs.serverTimestamp()
    };

    const result = await this.fs.addDoc(ref, payload);

    return {
      id: result.id,
      ...recordData
    };
  }

  async getRecord(projectId, collectionId, recordId) {
    this.requireId(recordId, "Record ID");

    const ref = this.fs.doc(
      this.db,
      `${this.recordsPath(projectId, collectionId)}/${recordId}`
    );

    const snapshot = await this.fs.getDoc(ref);

    if (!snapshot.exists()) {
      return null;
    }

    return {
      id: snapshot.id,
      ...snapshot.data()
    };
  }

  async updateRecord(
    projectId,
    collectionId,
    recordId,
    updates
  ) {
    this.requireId(recordId, "Record ID");

    const ref = this.fs.doc(
      this.db,
      `${this.recordsPath(projectId, collectionId)}/${recordId}`
    );

    await this.fs.updateDoc(ref, {
      ...updates,
      updatedAt: this.fs.serverTimestamp()
    });

    return this.getRecord(projectId, collectionId, recordId);
  }

  async deleteRecord(projectId, collectionId, recordId) {
    this.requireId(recordId, "Record ID");

    const ref = this.fs.doc(
      this.db,
      `${this.recordsPath(projectId, collectionId)}/${recordId}`
    );

    await this.fs.deleteDoc(ref);

    return { success: true };
  }

  // CONNECTION CHECK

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
