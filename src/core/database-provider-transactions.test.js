/*
 * BALABASE PROVIDER TRANSACTION INTEGRATION TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import { BalaBaseDatabase } from "./database.js";
import { StorageInterface } from "../storage/storage-interface.js";

class TransactionalTestProvider {
  constructor() {
    this.transactions = 0;
    this.closed = false;
  }

  async runInTransaction(callback) {
    this.transactions++;
    return callback({ transactionId: "test-transaction" });
  }

  async checkConnection() {
    return { connected: true };
  }

  async listCollections() { return []; }
  async createCollection() { return null; }
  async getCollection() { return null; }
  async updateCollection() { return null; }
  async deleteCollection() { return { success: true }; }
  async listRecords() { return []; }
  async createRecord() { return null; }
  async getRecord() { return null; }
  async updateRecord() { return null; }
  async deleteRecord() { return { success: true }; }
}

class LegacyTestProvider extends StorageInterface {
  async checkConnection() { return { connected: true }; }
  async listCollections() { return []; }
  async createCollection() { return null; }
  async getCollection() { return null; }
  async updateCollection() { return null; }
  async deleteCollection() { return { success: true }; }
  async listRecords() { return []; }
  async createRecord() { return null; }
  async getRecord() { return null; }
  async updateRecord() { return null; }
  async deleteRecord() { return { success: true }; }
}

test("1. delegates writes to a provider transaction", async () => {
  const provider = new TransactionalTestProvider();
  const database = new BalaBaseDatabase(provider);

  const result = await database.runWriteTransaction(
    async () => "committed"
  );

  assert.equal(result, "committed");
  assert.equal(provider.transactions, 1);
});

test("2. propagates transaction errors without retrying outside the transaction", async () => {
  const provider = new TransactionalTestProvider();
  const database = new BalaBaseDatabase(provider);

  await assert.rejects(
    () => database.runWriteTransaction(async () => {
      throw new Error("transaction failure");
    }),
    /transaction failure/
  );

  assert.equal(provider.transactions, 1);
});

test("3. preserves compatibility with providers using the abstract transaction method", async () => {
  const provider = new LegacyTestProvider();
  const database = new BalaBaseDatabase(provider);

  const result = await database.runWriteTransaction(
    async () => "legacy-compatible"
  );

  assert.equal(result, "legacy-compatible");
  assert.equal(database.writeCoordinator, null);
});
