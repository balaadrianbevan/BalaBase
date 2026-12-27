
/*
 * BALABASE DATABASE WRITE COORDINATOR TESTS
 * Version: 1.0.0
 *
 * Tests transaction context forwarding,
 * committed results, rollback and statistics.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  SQLiteStorageAdapter
} from "./sqlite-adapter.js";

import {
  DatabaseWriteCoordinator
} from "./database-write-coordinator.js";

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

const storage = new SQLiteStorageAdapter({
  databasePath: ":memory:"
});

try {
  const collection = await storage.createCollection(
    "coordinator-user",
    "coordinator-project",
    {
      name: "coordinator_records",
      description: "Write coordinator tests",
      fields: [
        {
          name: "name",
          type: "text"
        }
      ]
    }
  );

  const coordinator =
    new DatabaseWriteCoordinator(storage);

  const transactionBaseline =
    coordinator.getStats().transactionManager;

  await test(
    "Create a valid write coordinator",
    async () => {
      assert.ok(coordinator);

      const stats = coordinator.getStats();

      assert.equal(stats.pending, 0);
      assert.equal(
        stats.maxPendingTransactions,
        100
      );

      assert.ok(stats.transactionManager);
    }
  );

  await test(
    "Forward the complete transaction context",
    async () => {
      let receivedContext;

      const transaction =
        await coordinator.runTransaction(
          async context => {
            receivedContext = context;

            return "context verified";
          }
        );

      assert.ok(receivedContext);

      assert.equal(
        receivedContext.adapter,
        storage
      );

      assert.equal(
        receivedContext.database,
        storage.database
      );

      assert.equal(
        receivedContext.transactionAdapter,
        storage.transactionAdapter
      );

      assert.equal(
        typeof receivedContext.transactionId,
        "string"
      );

      assert.ok(
        receivedContext.transactionId.length > 0
      );

      assert.equal(transaction.success, true);

      assert.equal(
        transaction.transactionId,
        receivedContext.transactionId
      );

      assert.equal(
        transaction.result,
        "context verified"
      );
    }
  );

  await test(
    "Commit a record through the transaction context",
    async () => {
      const transaction =
        await coordinator.runTransaction(
          async ({ adapter, transactionId }) => {
            assert.equal(adapter, storage);

            return adapter.createRecord(
              "coordinator-user",
              "coordinator-project",
              collection.id,
              {
                name: "Committed coordinator record"
              }
            );
          }
        );

      assert.equal(transaction.success, true);

      assert.equal(
        transaction.result.name,
        "Committed coordinator record"
      );

      assert.ok(transaction.transactionId);
    }
  );

  await test(
    "Roll back writes when the callback fails",
    async () => {
      await assert.rejects(
        () => coordinator.runTransaction(
          async ({ adapter }) => {
            await adapter.createRecord(
              "coordinator-user",
              "coordinator-project",
              collection.id,
              {
                name: "Must not remain"
              }
            );

            throw new Error(
              "Coordinator rollback test."
            );
          }
        ),
        /Coordinator rollback test/
      );

      const records = await storage.listRecords(
        "coordinator-user",
        "coordinator-project",
        collection.id
      );

      assert.equal(
        records.some(
          record => record.name === "Must not remain"
        ),
        false
      );
    }
  );

  await test(
    "Reject an invalid transaction callback",
    async () => {
      await assert.rejects(
        () => coordinator.runTransaction(null),
        /callback must be a function/
      );
    }
  );

  await test(
    "Report accurate coordinator statistics",
    async () => {
      const stats = coordinator.getStats();

      assert.equal(stats.pending, 0);
      assert.equal(stats.accepted, 3);
      assert.equal(stats.completed, 2);

      assert.equal(
        stats.transactionManager.pending,
        0
      );

      assert.equal(
        stats.transactionManager.started -
          transactionBaseline.started,
        3
      );

      assert.equal(
        stats.transactionManager.committed -
          transactionBaseline.committed,
        2
      );

      assert.equal(
        stats.transactionManager.rolledBack -
          transactionBaseline.rolledBack,
        1
      );

      assert.equal(
        stats.transactionManager.rollbackFailed -
          transactionBaseline.rollbackFailed,
        0
      );

      assert.equal(stats.available, true);
    }
  );

} finally {
  storage.close();

  console.log("\n--------------------------------");
  console.log("BALABASE WRITE COORDINATOR RESULTS");
  console.log("--------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("--------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      "ALL WRITE COORDINATOR TESTS PASSED."
    );
  }
}
