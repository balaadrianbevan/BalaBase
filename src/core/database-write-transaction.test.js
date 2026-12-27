
/*
 * BALABASE CORE DATABASE WRITE TRANSACTION TESTS
 * Version: 2.1.0
 *
 * Tests transaction integration, rollback,
 * concurrent writes and transaction statistics.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  SQLiteStorageAdapter
} from "../storage/sqlite-adapter.js";

import {
  BalaBaseDatabase
} from "./database.js";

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

const directory = mkdtempSync(
  join(tmpdir(), "balabase-write-transaction-")
);

let storage;

try {
  storage = new SQLiteStorageAdapter({
    databasePath: join(directory, "database.sqlite")
  });

  const database = new BalaBaseDatabase(storage);

  await test(
    "Automatically configure the SQLite write coordinator",
    async () => {
      assert.ok(database.writeCoordinator);

      const stats = database.getWriteTransactionStats();

      assert.equal(stats.pending, 0);
      assert.equal(
        stats.maxPendingTransactions,
        100
      );

      assert.ok(stats.transactionManager);
    }
  );

  await test(
    "Roll back a failed write transaction",
    async () => {
      await assert.rejects(
        () => database.runWriteTransaction(
          async () => {
            await storage.createCollection(
              "rollback-user",
              "rollback-project",
              {
                name: "temporary_collection",
                fields: []
              }
            );

            throw new Error("Forced rollback test.");
          }
        ),
        /Forced rollback test/
      );

      const collections = await database.listCollections(
        "rollback-user",
        "rollback-project"
      );

      assert.equal(collections.length, 0);

      const stats = database.getWriteTransactionStats();

      assert.equal(
        stats.transactionManager.rolledBack,
        1
      );

      assert.equal(stats.pending, 0);
    }
  );

  let collection;

  await test(
    "Create a collection inside a committed transaction",
    async () => {
      collection = await database.createCollection(
        "write-user",
        "write-project",
        {
          name: "customers",
          description: "Transaction integration tests",
          fields: [
            {
              name: "name",
              type: "text"
            }
          ]
        }
      );

      assert.ok(collection.id);
      assert.equal(collection.name, "customers");
    }
  );

  let record;

  await test(
    "Create a record inside a committed transaction",
    async () => {
      record = await database.createRecord(
        "write-user",
        "write-project",
        collection.id,
        {
          name: "Bala"
        }
      );

      assert.ok(record.id);
      assert.equal(record.name, "Bala");
    }
  );

  await test(
    "Update a record inside a committed transaction",
    async () => {
      const updated = await database.updateRecord(
        "write-user",
        "write-project",
        collection.id,
        record.id,
        {
          name: "Updated Bala"
        }
      );

      assert.equal(updated.name, "Updated Bala");
    }
  );

  await test(
    "Delete a record inside a committed transaction",
    async () => {
      const result = await database.deleteRecord(
        "write-user",
        "write-project",
        collection.id,
        record.id
      );

      assert.equal(result.success, true);

      const deleted = await database.getRecord(
        "write-user",
        "write-project",
        collection.id,
        record.id
      );

      assert.equal(deleted, null);
    }
  );

  await test(
    "Delete a collection inside a committed transaction",
    async () => {
      const result = await database.deleteCollection(
        "write-user",
        "write-project",
        collection.id
      );

      assert.equal(result.success, true);

      const deleted = await database.getCollection(
        "write-user",
        "write-project",
        collection.id
      );

      assert.equal(deleted, null);
    }
  );

  await test(
    "Serialize concurrent collection writes",
    async () => {
      const results = await Promise.all(
        Array.from(
          { length: 5 },
          (_, index) =>
            database.createCollection(
              "parallel-user",
              "parallel-project",
              {
                name: `collection_${index}`,
                fields: [
                  {
                    name: "value",
                    type: "text"
                  }
                ]
              }
            )
        )
      );

      assert.equal(results.length, 5);

      const collections = await database.listCollections(
        "parallel-user",
        "parallel-project"
      );

      assert.equal(collections.length, 5);
    }
  );

  await test(
    "Report accurate committed and rollback statistics",
    async () => {
      const stats = database.getWriteTransactionStats();
      const transactionStats = stats.transactionManager;

      assert.equal(stats.pending, 0);

      assert.equal(
        transactionStats.pending,
        0
      );

      assert.equal(
        transactionStats.rolledBack,
        1
      );

      assert.equal(
        transactionStats.committed,
        10
      );

      assert.equal(
        transactionStats.started,
        11
      );
    }
  );

} finally {
  if (storage) {
    storage.close();
  }

  rmSync(directory, {
    recursive: true,
    force: true
  });

  console.log("\nBALABASE WRITE TRANSACTION RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL WRITE TRANSACTION TESTS PASSED.");
  }
}
