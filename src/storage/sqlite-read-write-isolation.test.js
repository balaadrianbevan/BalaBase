
/*
 * BALABASE SQLITE READ-WRITE ISOLATION TESTS
 * Version: 1.1.0
 *
 * Tests:
 * - Read-operation statistics
 * - Transaction read-your-own-writes
 * - Rollback before queued reads
 * - Reads waiting for queued transactions
 * - Reads after writes
 * - Nested read operations
 * - Failed read queue recovery
 * - Zero pending operations after completion
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  SQLiteStorageAdapter
} from "./sqlite-adapter.js";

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

function createGate() {
  let release;

  const promise = new Promise(resolve => {
    release = resolve;
  });

  return {
    promise,
    release
  };
}

function createSignal() {
  let signal;

  const promise = new Promise(resolve => {
    signal = resolve;
  });

  return {
    promise,
    signal
  };
}

function assertNoPendingOperations(storage) {
  const stats = storage.getTransactionStats();

  assert.equal(stats.pending, 0);
  assert.equal(stats.pendingReads, 0);
  assert.equal(stats.pendingOperations, 0);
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
      assertNoPendingOperations(storage);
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

      assertNoPendingOperations(storage);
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

      const gate = createGate();
      const ready = createSignal();

      const transactionTask =
        storage.runInTransaction(async () => {
          await storage.updateRecord(
            userId,
            projectId,
            collection.id,
            record.id,
            {
              value: "uncommitted-value"
            }
          );

          ready.signal();

          await gate.promise;

          throw new Error("Intentional rollback.");
        });

      let readTask;

      try {
        await ready.promise;

        readTask = storage.getRecord(
          userId,
          projectId,
          collection.id,
          record.id
        );

        const waitingStats =
          storage.getTransactionStats();

        assert.equal(
          waitingStats.pendingReads,
          1
        );

        assert.ok(
          waitingStats.pending >= 1
        );
      } finally {
        gate.release();
      }

      await assert.rejects(
        transactionTask,
        /Intentional rollback/
      );

      const after = await readTask;

      assert.equal(
        after.value,
        before.value
      );

      assertNoPendingOperations(storage);
    }
  );

  await test(
    "Standalone reads wait for earlier queued transactions",
    async () => {
      const gate = createGate();
      const ready = createSignal();

      const transactionTask =
        storage.runInTransaction(async () => {
          await storage.updateRecord(
            userId,
            projectId,
            collection.id,
            record.id,
            {
              value: "queued-transaction-value"
            }
          );

          ready.signal();

          await gate.promise;
        });

      let readTask;

      try {
        await ready.promise;

        readTask = storage.getRecord(
          userId,
          projectId,
          collection.id,
          record.id
        );

        const stats = storage.getTransactionStats();

        assert.equal(
          stats.pendingReads,
          1
        );

        assert.ok(stats.pending >= 1);
      } finally {
        gate.release();
      }

      await transactionTask;

      const result = await readTask;

      assert.equal(
        result.value,
        "queued-transaction-value"
      );

      assertNoPendingOperations(storage);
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

      assert.equal(
        update.value,
        "latest-value"
      );

      const result = await storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      assert.equal(
        result.value,
        "latest-value"
      );

      assertNoPendingOperations(storage);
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

      assertNoPendingOperations(storage);
    }
  );

  await test(
    "Read operation failures do not break the queue",
    async () => {
      await assert.rejects(
        storage.runReadOperation(async () => {
          throw new Error(
            "Intentional read failure."
          );
        }),
        /Intentional read failure/
      );

      const result = await storage.getRecord(
        userId,
        projectId,
        collection.id,
        record.id
      );

      assert.equal(
        result.value,
        "latest-value"
      );

      assertNoPendingOperations(storage);
    }
  );

  await test(
    "All read and write operations finish with zero pending work",
    async () => {
      assertNoPendingOperations(storage);
    }
  );

} finally {
  const finalStats = storage.getTransactionStats();

  console.log(
    "\nFINAL SQLITE READ-WRITE STATISTICS:"
  );

  console.log(finalStats);

  if (finalStats.pendingOperations === 0) {
    storage.close();

    console.log("SQLite connection closed successfully.");
  } else {
    console.error(
      "SQLite connection was not closed because operations remain pending."
    );

    failed++;
  }

  console.log("\n--------------------------------");
  console.log("BALABASE READ-WRITE ISOLATION RESULTS");
  console.log("--------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("--------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      "ALL READ-WRITE ISOLATION TESTS PASSED."
    );
  }
}
