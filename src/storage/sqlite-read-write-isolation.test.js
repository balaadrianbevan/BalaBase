
/*
 * BALABASE SQLITE READ WRITE ISOLATION TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { SQLiteStorageAdapter } from "./sqlite-adapter.js";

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

function delay(milliseconds) {
  return new Promise(resolve =>
    setTimeout(resolve, milliseconds)
  );
}

const storage = new SQLiteStorageAdapter({
  databasePath: ":memory:"
});

const userId = "isolation-user";
const projectId = "isolation-project";

let collection;
let record;

try {
  collection = await storage.createCollection(
    userId,
    projectId,
    {
      name: "isolation_records",
      fields: [
        {
          name: "value",
          type: "text"
        }
      ]
    }
  );

  record = await storage.createRecord(
    userId,
    projectId,
    collection.id,
    {
      value: "original"
    }
  );

  await test(
    "Read operations expose their pending-operation statistics",
    async () => {
      const stats = storage.getTransactionStats();

      assert.equal(stats.pending, 0);
      assert.equal(stats.pendingReads, 0);
      assert.equal(stats.pendingOperations, 0);
    }
  );

  await test(
    "Reads inside a transaction see their own writes",
    async () => {
      await storage.runInTransaction(async () => {
        await storage.updateRecord(
          userId,
          projectId,
          collection.id,
          record.id,
          {
            value: "transaction-value"
          }
        );

        const current = await storage.getRecord(
          userId,
          projectId,
          collection.id,
          record.id
        );

        assert.equal(
          current.value,
          "transaction-value"
        );
      });

      const committed = await storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      assert.equal(
        committed.value,
        "transaction-value"
      );
    }
  );

  await test(
    "Failed transactions roll back before queued reads execute",
    async () => {
      const before = await storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      let releaseTransaction;

      const gate = new Promise(resolve => {
        releaseTransaction = resolve;
      });

      const transactionTask = storage.runInTransaction(
        async () => {
          await storage.updateRecord(
            userId,
            projectId,
            collection.id,
            record.id,
            {
              value: "uncommitted-value"
            }
          );

          await gate;

          throw new Error("Intentional rollback.");
        }
      );

      while (
        storage.getTransactionStats().started === 1
      ) {
        await delay(1);
      }

      const readTask = storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      releaseTransaction();

      await assert.rejects(
        transactionTask,
        /Intentional rollback/
      );

      const after = await readTask;

      assert.equal(after.value, before.value);
    }
  );

  await test(
    "Standalone reads wait for earlier queued transactions",
    async () => {
      let releaseTransaction;

      const gate = new Promise(resolve => {
        releaseTransaction = resolve;
      });

      let transactionReady = false;

      const transactionTask = storage.runInTransaction(
        async () => {
          await storage.updateRecord(
            userId,
            projectId,
            collection.id,
            record.id,
            {
              value: "queued-transaction-value"
            }
          );

          transactionReady = true;
          await gate;
        }
      );

      while (!transactionReady) {
        await delay(1);
      }

      const readTask = storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      assert.equal(
        storage.getTransactionStats().pendingReads,
        1
      );

      releaseTransaction();

      await transactionTask;

      const result = await readTask;

      assert.equal(
        result.value,
        "queued-transaction-value"
      );
    }
  );

  await test(
    "Reads complete after queued writes",
    async () => {
      const update = await storage.updateRecord(
        userId,
        projectId,
        collection.id,
        record.id,
        {
          value: "latest-value"
        }
      );

      assert.equal(update.value, "latest-value");

      const result = await storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      assert.equal(result.value, "latest-value");
    }
  );

  await test(
    "Nested reads do not deadlock",
    async () => {
      const collections = await storage.listCollections(
        userId,
        projectId
      );

      assert.equal(collections.length, 1);

      const records = await storage.listRecords(
        userId,
        projectId,
        collection.id
      );

      assert.equal(records.length, 1);
    }
  );

  await test(
    "Read operation failures do not break the queue",
    async () => {
      await assert.rejects(
        storage.runReadOperation(async () => {
          throw new Error("Intentional read failure.");
        }),
        /Intentional read failure/
      );

      const result = await storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      assert.equal(result.value, "latest-value");
    }
  );

  await test(
    "All read and write operations finish with zero pending work",
    async () => {
      const stats = storage.getTransactionStats();

      assert.equal(stats.pending, 0);
      assert.equal(stats.pendingReads, 0);
      assert.equal(stats.pendingOperations, 0);
    }
  );

} finally {
  storage.close();

  console.log("\nBALABASE READ WRITE ISOLATION RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      "ALL READ WRITE ISOLATION TESTS PASSED."
    );
  }
}
