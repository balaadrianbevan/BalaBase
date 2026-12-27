
/*
 * BALABASE TRANSACTION CONTROLLER CONTAINMENT TESTS
 * Version: 2.2.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseConcurrencyController
} from "./database-concurrency-controller.js";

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

await test(
  "Reject new controller writes after rollback failure",
  async () => {
    const database = {
      exec(sql) {
        if (
          sql === "COMMIT;" ||
          sql === "ROLLBACK;"
        ) {
          throw new Error("Simulated SQLite failure.");
        }
      }
    };

    const adapter = { database };

    const controller =
      new DatabaseConcurrencyController(
        adapter,
        {
          maxPendingTransactions: 5,
          transactionOptions: {
            maxBeginRetries: 0
          }
        }
      );

    await assert.rejects(
      () => controller.runTransaction(
        async () => "first"
      ),
      /Simulated SQLite failure/
    );

    assert.equal(
      controller.getStats().available,
      false
    );

    let callbackRan = false;

    await assert.rejects(
      () => controller.runTransaction(
        async () => {
          callbackRan = true;
        }
      ),
      error =>
        error.code ===
        "DATABASE_TRANSACTION_MANAGER_UNAVAILABLE"
    );

    const stats = controller.getStats();

    assert.equal(callbackRan, false);
    assert.equal(stats.pending, 0);
    assert.equal(stats.accepted, 1);
    assert.equal(stats.rejected, 1);
    assert.equal(stats.completed, 0);
    assert.equal(stats.available, false);
    assert.equal(
      stats.transactionManager.rollbackFailed,
      1
    );
  }
);

console.log("\nBALABASE CONTROLLER CONTAINMENT RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL CONTROLLER CONTAINMENT TESTS PASSED.");
}
