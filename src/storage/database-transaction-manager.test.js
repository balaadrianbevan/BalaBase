
/*
 * BALABASE DATABASE TRANSACTION MANAGER TESTS
 * Version: 2.0.0
 *
 * Tests atomic commits, rollbacks, serialized writes,
 * nested transaction rejection and transaction metrics.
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
  DatabaseTransactionManager
} from "./database-transaction-manager.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-transactions-")
);

const databasePath = join(
  directory,
  "transactions.sqlite"
);

let adapter;
let manager;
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

try {
  adapter = new SQLiteStorageAdapter({
    databasePath
  });

  manager = new DatabaseTransactionManager(adapter);

  const collection = await adapter.createCollection(
    "transaction-user",
    "transaction-project",
    {
      name: "transaction_records",
      description: "Transaction manager tests",
      fields: [
        { name: "name", type: "text" }
      ]
    }
  );

  collectionId = collection.id;

  await test(
    "Accept a valid transaction manager",
    async () => {
      assert.ok(manager);
      assert.equal(
        typeof manager.runTransaction,
        "function"
      );
    }
  );

  await test(
    "Commit a record atomically",
    async () => {
      const transaction = await manager.runTransaction(
        async ({ adapter: transactionAdapter }) => {
          return transactionAdapter.createRecord(
            "transaction-user",
            "transaction-project",
            collectionId,
            {
              name: "Committed record"
            }
          );
        }
      );

      assert.equal(transaction.success, true);
      assert.ok(transaction.transactionId);
      assert.equal(
        transaction.result.name,
        "Committed record"
      );
    }
  );

  await test(
    "Persist committed-write watermark atomically with successful transactions",
    async () => {
      const before = await adapter.getCommittedWriteWatermark();
      const transaction = await manager.runTransaction(async () => "watermark-check");
      const after = await adapter.getCommittedWriteWatermark();

      assert.equal(transaction.success, true);
      assert.equal(after.sequence, before.sequence + 1);
      assert.equal(after.lastTransactionId, transaction.transactionId);
      assert.ok(Number.isFinite(Date.parse(after.committedAt)));
    }
  );

  await test(
    "Do not advance committed-write watermark after rollback",
    async () => {
      const before = adapter.getCommittedWriteWatermark();
      await assert.rejects(() => manager.runTransaction(async () => {
        throw new Error("watermark rollback check");
      }), /watermark rollback check/);
      const after = adapter.getCommittedWriteWatermark();
      assert.equal(after.sequence, before.sequence);
      assert.equal(after.lastTransactionId, before.lastTransactionId);
    }
  );

  await test(
    "Roll back all writes when a transaction fails",
    async () => {
      await assert.rejects(
        () => manager.runTransaction(
          async ({ adapter: transactionAdapter }) => {
            await transactionAdapter.createRecord(
              "transaction-user",
              "transaction-project",
              collectionId,
              {
                name: "Must be rolled back"
              }
            );

            throw new Error("Intentional test failure");
          }
        ),
        /Intentional test failure/
      );

      const records = await adapter.listRecords(
        "transaction-user",
        "transaction-project",
        collectionId
      );

      assert.equal(
        records.some(
          record => record.name === "Must be rolled back"
        ),
        false
      );
    }
  );

  await test(
    "Serialize concurrent transactions",
    async () => {
      const tasks = Array.from(
        { length: 10 },
        (_, index) =>
          manager.runTransaction(
            async ({ adapter: transactionAdapter }) => {
              await transactionAdapter.createRecord(
                "transaction-user",
                "transaction-project",
                collectionId,
                {
                  name: `Concurrent ${index}`
                }
              );

              await Promise.resolve();
              return index;
            }
          )
      );

      const results = await Promise.all(tasks);

      assert.equal(results.length, 10);
      assert.ok(
        results.every(result => result.success)
      );

      const records = await adapter.listRecords(
        "transaction-user",
        "transaction-project",
        collectionId
      );

      assert.equal(
        records.filter(record =>
          record.name.startsWith("Concurrent ")
        ).length,
        10
      );
    }
  );

  await test(
    "Reject nested transactions on the same database",
    async () => {
      await assert.rejects(
        () => manager.runTransaction(async () => {
          return manager.runTransaction(async () => {
            return "nested";
          });
        }),
        /Nested transactions/
      );
    }
  );

  await test(
    "Reject an invalid transaction callback",
    async () => {
      await assert.rejects(
        () => manager.runTransaction(null),
        /callback must be a function/
      );
    }
  );

  await test(
    "Expose transaction statistics",
    async () => {
      const stats = manager.getStats();

      assert.ok(stats.started >= 12);
      assert.ok(stats.committed >= 11);
      assert.ok(stats.rolledBack >= 1);
      assert.ok(stats.failed >= 1);
      assert.equal(stats.pending, 0);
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
