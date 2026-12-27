
/*
 * BALABASE DATABASE CONCURRENCY CONTROLLER TESTS
 *
 * Version: 2.0.0
 *
 * Tests bounded pending transactions, concurrent writes,
 * queue rejection and controller metrics.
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
} from "./sqlite-adapter.js";

import {
  DatabaseConcurrencyController
} from "./database-concurrency-controller.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-concurrency-")
);

const databasePath = join(
  directory,
  "concurrency.sqlite"
);

let adapter;
let collectionId;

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

function deferred() {
  let resolve;

  const promise = new Promise(done => {
    resolve = done;
  });

  return {
    promise,
    resolve
  };
}

try {
  adapter = new SQLiteStorageAdapter({
    databasePath
  });

  const collection = await adapter.createCollection(
    "concurrency-user",
    "concurrency-project",
    {
      name: "concurrency_records",
      description: "Concurrency controller tests",
      fields: [
        { name: "name", type: "text" }
      ]
    }
  );

  collectionId = collection.id;

  const controller = new DatabaseConcurrencyController(
    adapter,
    {
      maxPendingTransactions: 10
    }
  );

  await test(
    "Accept a valid concurrency controller",
    async () => {
      assert.ok(controller);

      assert.equal(
        controller.maxPendingTransactions,
        10
      );
    }
  );

  await test(
    "Complete multiple concurrent transactions",
    async () => {
      const tasks = Array.from(
        { length: 6 },
        (_, index) =>
          controller.runTransaction(
            async ({ adapter: transactionAdapter }) => {
              await transactionAdapter.createRecord(
                "concurrency-user",
                "concurrency-project",
                collectionId,
                {
                  name: `Parallel ${index}`
                }
              );

              return index;
            }
          )
      );

      const results = await Promise.all(tasks);

      assert.equal(results.length, 6);

      assert.ok(
        results.every(result => result.success)
      );

      const records = await adapter.listRecords(
        "concurrency-user",
        "concurrency-project",
        collectionId
      );

      assert.equal(
        records.filter(record =>
          record.name.startsWith("Parallel ")
        ).length,
        6
      );
    }
  );

  await test(
    "Reject transactions when the pending limit is reached",
    async () => {
      const limitedController =
        new DatabaseConcurrencyController(
          adapter,
          {
            maxPendingTransactions: 2
          }
        );

      const started = deferred();
      const release = deferred();

      const first = limitedController.runTransaction(
        async () => {
          started.resolve();

          await release.promise;

          return "first";
        }
      );

      await started.promise;

      const second = limitedController.runTransaction(
        async () => "second"
      );

      await assert.rejects(
        () => limitedController.runTransaction(
          async () => "third"
        ),
        /queue is full/
      );

      assert.equal(
        limitedController.getStats().pending,
        2
      );

      release.resolve();

      const results = await Promise.all([
        first,
        second
      ]);

      assert.equal(results.length, 2);

      assert.ok(
        results.every(result => result.success)
      );

      const stats = limitedController.getStats();

      assert.equal(stats.accepted, 2);
      assert.equal(stats.rejected, 1);
      assert.equal(stats.completed, 2);
      assert.equal(stats.pending, 0);
    }
  );

  await test(
    "Reject an invalid queue limit",
    async () => {
      assert.throws(
        () => new DatabaseConcurrencyController(
          adapter,
          {
            maxPendingTransactions: 0
          }
        ),
        /maxPendingTransactions/
      );
    }
  );

  await test(
    "Reject a transaction callback that is not a function",
    async () => {
      await assert.rejects(
        () => controller.runTransaction(null),
        /callback must be a function/
      );
    }
  );

  await test(
    "Keep records isolated between users",
    async () => {
      await assert.rejects(
        () => adapter.listRecords(
          "another-user",
          "concurrency-project",
          collectionId
        ),
        /Collection does not exist/
      );

      const originalRecords = await adapter.listRecords(
        "concurrency-user",
        "concurrency-project",
        collectionId
      );

      assert.equal(
        originalRecords.filter(record =>
          record.name.startsWith("Parallel ")
        ).length,
        6
      );
    }
  );

} finally {
  if (adapter) {
    adapter.close();
  }

  rmSync(directory, {
    recursive: true,
    force: true
  });

  console.log("\n--------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("--------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  }
}
