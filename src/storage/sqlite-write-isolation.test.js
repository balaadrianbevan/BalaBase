
/*
 * BALABASE SQLITE WRITE ISOLATION TESTS
 * Version: 1.2.0
 *
 * Tests:
 * - Standalone write coordination
 * - Active transaction reuse
 * - Concurrent write serialization
 * - Rollback behaviour
 * - Connection lifecycle protection
 * - Safe transaction cleanup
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

const storage = new SQLiteStorageAdapter({
  databasePath: ":memory:"
});

let collection;

try {
  collection = await storage.createCollection(
    "isolation-user",
    "isolation-project",
    {
      name: "isolation_records",
      description: "SQLite write isolation tests",
      fields: [
        {
          name: "value",
          type: "string"
        }
      ]
    }
  );

  await test(
    "Standalone writes use the transaction manager",
    async () => {
      const before =
        storage.getTransactionStats().started;

      await storage.createRecord(
        "isolation-user",
        "isolation-project",
        collection.id,
        {
          value: "standalone"
        }
      );

      const stats = storage.getTransactionStats();

      assert.equal(stats.started, before + 1);
      assert.equal(stats.pending, 0);
      assert.equal(stats.pendingOperations, 0);
    }
  );

  await test(
    "Writes inside an active transaction reuse it",
    async () => {
      const before =
        storage.getTransactionStats().started;

      await storage.runInTransaction(async () => {
        await storage.createRecord(
          "isolation-user",
          "isolation-project",
          collection.id,
          {
            value: "inside-transaction"
          }
        );
      });

      const after =
        storage.getTransactionStats().started;

      assert.equal(after, before + 1);
    }
  );

  await test(
    "Outside writes wait for an active transaction",
    async () => {
      let release;
      let signalStarted;

      const started = new Promise(resolve => {
        signalStarted = resolve;
      });

      const gate = new Promise(resolve => {
        release = resolve;
      });

      const transaction =
        storage.runInTransaction(async () => {
          signalStarted();

          await gate;

          await storage.createRecord(
            "isolation-user",
            "isolation-project",
            collection.id,
            {
              value: "first-transaction"
            }
          );
        });

      let outsideWrite;

      try {
        await started;

        outsideWrite = storage.createRecord(
          "isolation-user",
          "isolation-project",
          collection.id,
          {
            value: "outside-write"
          }
        );

        assert.equal(
          storage.getTransactionStats().pending,
          2
        );

      } finally {
        release();
      }

      await transaction;
      await outsideWrite;

      const records = await storage.listRecords(
        "isolation-user",
        "isolation-project",
        collection.id
      );

      assert.ok(
        records.some(
          record => record.value === "first-transaction"
        )
      );

      assert.ok(
        records.some(
          record => record.value === "outside-write"
        )
      );

      const stats = storage.getTransactionStats();

      assert.equal(stats.pending, 0);
      assert.equal(stats.pendingReads, 0);
      assert.equal(stats.pendingOperations, 0);
    }
  );

  await test(
    "Failed transactions roll back adapter writes",
    async () => {
      await assert.rejects(
        () => storage.runInTransaction(async () => {
          await storage.createRecord(
            "isolation-user",
            "isolation-project",
            collection.id,
            {
              value: "must-rollback"
            }
          );

          throw new Error(
            "Isolation rollback test."
          );
        }),
        /Isolation rollback test/
      );

      const records = await storage.listRecords(
        "isolation-user",
        "isolation-project",
        collection.id
      );

      assert.equal(
        records.some(
          record => record.value === "must-rollback"
        ),
        false
      );

      const stats = storage.getTransactionStats();

      assert.equal(stats.pending, 0);
      assert.equal(stats.pendingReads, 0);
      assert.equal(stats.pendingOperations, 0);
    }
  );

  await test(
    "Connection cannot close with pending transactions",
    async () => {
      let release;
      let signalStarted;

      const started = new Promise(resolve => {
        signalStarted = resolve;
      });

      const gate = new Promise(resolve => {
        release = resolve;
      });

      const transaction =
        storage.runInTransaction(async () => {
          signalStarted();
          await gate;
        });

      let closeError;

      try {
        await started;

        try {
          storage.close();
        } catch (error) {
          closeError = error;
        }

      } finally {
        release();
      }

      /*
       * Always wait for transaction completion
       * before making further assertions.
       */
      await transaction;

      assert.ok(
        closeError instanceof Error,
        "Closing during a pending transaction must fail."
      );

      assert.match(
        closeError.message,
        /database operations are pending/i
      );

      const finalStats = storage.getTransactionStats();

      assert.equal(finalStats.pending, 0);
      assert.equal(finalStats.pendingReads, 0);
      assert.equal(finalStats.pendingOperations, 0);

      assert.equal(storage.closed, false);
    }
  );

  await test(
    "Closed connections reject new writes",
    async () => {
      const stats = storage.getTransactionStats();

      assert.equal(stats.pending, 0);
      assert.equal(stats.pendingReads, 0);
      assert.equal(stats.pendingOperations, 0);

      storage.close();

      assert.equal(storage.closed, true);

      await assert.rejects(
        () => storage.createRecord(
          "isolation-user",
          "isolation-project",
          collection.id,
          {
            value: "after-close"
          }
        ),
        /connection is closed/i
      );
    }
  );

} finally {
  if (!storage.closed) {
    const finalStats = storage.getTransactionStats();

    console.log(
      "SQLITE FINAL CLEANUP STATS:",
      finalStats
    );

    if (finalStats.pendingOperations === 0) {
      storage.close();
    } else {
      console.error(
        "SQLite connection was not closed because operations remain pending."
      );

      failed++;
    }
  }

  console.log("\n--------------------------------");
  console.log("SQLITE WRITE ISOLATION RESULTS");
  console.log("--------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("--------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      "ALL SQLITE WRITE ISOLATION TESTS PASSED."
    );
  }
}
