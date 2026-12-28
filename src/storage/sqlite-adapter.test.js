
/*
 * BALABASE SQLITE STORAGE TESTS
 * Module: Independent Database Storage
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { SQLiteStorageAdapter } from "./sqlite-adapter.js";

const adapter = new SQLiteStorageAdapter({
  databasePath: ":memory:"
});

let collectionId;
let recordId;
let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

try {
  await test("Connect to SQLite database", async () => {
    const result = await adapter.checkConnection();

    assert.equal(result.connected, true);
    assert.equal(result.provider, "BalaBase SQLite");
  });

  await test("Initialize committed-write watermark at sequence zero", async () => {
    const watermark = await adapter.getCommittedWriteWatermark();
    assert.equal(watermark.sequence, 0);
    assert.equal(watermark.lastTransactionId, null);
    assert.equal(watermark.committedAt, null);
  });

  await test("Advance committed-write watermark for a successful storage write", async () => {
    await adapter.createCollection("watermark-user", "watermark-project", {
      name: "watermark_collection",
      fields: []
    });
    const watermark = await adapter.getCommittedWriteWatermark();
    assert.equal(watermark.sequence, 1);
    assert.ok(watermark.lastTransactionId);
    assert.ok(Number.isFinite(Date.parse(watermark.committedAt)));
  });

  await test("Create a database collection", async () => {
    const collection = await adapter.createCollection(
      "user-1",
      "project-1",
      {
        name: "customers",
        description: "Customer records",
        fields: [
          { name: "name", type: "text" },
          { name: "email", type: "text" }
        ]
      }
    );

    assert.ok(collection.id);
    assert.equal(collection.name, "customers");

    collectionId = collection.id;
  });

  await test("Retrieve an existing collection", async () => {
    const collection = await adapter.getCollection(
      "user-1",
      "project-1",
      collectionId
    );

    assert.ok(collection);
    assert.equal(collection.id, collectionId);
  });

  await test("List collections for a project", async () => {
    const collections = await adapter.listCollections(
      "user-1",
      "project-1"
    );

    assert.equal(collections.length, 1);
    assert.equal(collections[0].name, "customers");
  });

  await test("Keep collections isolated between users", async () => {
    const collections = await adapter.listCollections(
      "user-2",
      "project-1"
    );

    assert.equal(collections.length, 0);
  });

  await test("Update collection details", async () => {
    const updated = await adapter.updateCollection(
      "user-1",
      "project-1",
      collectionId,
      {
        description: "Updated customer records"
      }
    );

    assert.equal(
      updated.description,
      "Updated customer records"
    );
  });

  await test("Create a database record", async () => {
    const record = await adapter.createRecord(
      "user-1",
      "project-1",
      collectionId,
      {
        name: "Test Customer",
        email: "customer@example.com"
      }
    );

    assert.ok(record.id);
    assert.equal(record.name, "Test Customer");

    recordId = record.id;
  });

  await test("Retrieve a database record", async () => {
    const record = await adapter.getRecord(
      "user-1",
      "project-1",
      collectionId,
      recordId
    );

    assert.ok(record);
    assert.equal(record.email, "customer@example.com");
  });

  await test("List records in a collection", async () => {
    const records = await adapter.listRecords(
      "user-1",
      "project-1",
      collectionId
    );

    assert.equal(records.length, 1);
    assert.equal(records[0].id, recordId);
  });

  await test("Update a database record", async () => {
    const updated = await adapter.updateRecord(
      "user-1",
      "project-1",
      collectionId,
      recordId,
      {
        name: "Updated Customer",
        email: "updated@example.com"
      }
    );

    assert.equal(updated.name, "Updated Customer");
    assert.equal(updated.email, "updated@example.com");
  });

  await test("Reject invalid record data", async () => {
    await assert.rejects(
      () => adapter.createRecord(
        "user-1",
        "project-1",
        collectionId,
        null
      )
    );
  });

  await test("Reject reserved record fields", async () => {
    await assert.rejects(
      () => adapter.createRecord(
        "user-1",
        "project-1",
        collectionId,
        {
          id: "forbidden-id",
          name: "Invalid"
        }
      )
    );
  });

  await test("Prevent another user from reading records", async () => {
    const record = await adapter.getRecord(
      "user-2",
      "project-1",
      collectionId,
      recordId
    );

    assert.equal(record, null);
  });

  await test("Delete a database record", async () => {
    const result = await adapter.deleteRecord(
      "user-1",
      "project-1",
      collectionId,
      recordId
    );

    assert.equal(result.success, true);

    const deleted = await adapter.getRecord(
      "user-1",
      "project-1",
      collectionId,
      recordId
    );

    assert.equal(deleted, null);
  });

  await test("Delete a database collection", async () => {
    const result = await adapter.deleteCollection(
      "user-1",
      "project-1",
      collectionId
    );

    assert.equal(result.success, true);
  });

  await test("Reject access to a deleted collection", async () => {
    const collection = await adapter.getCollection(
      "user-1",
      "project-1",
      collectionId
    );

    assert.equal(collection, null);
  });

} finally {
  adapter.close();

  console.log("\n------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  }
}
