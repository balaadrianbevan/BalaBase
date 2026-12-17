
/*
 * BALABASE TRANSACTION FAILURE CONTAINMENT TESTS
 * Version: 2.2.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseTransactionManager
} from "./database-transaction-manager.js";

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

  return { promise, resolve };
}

await test(
  "Quarantine a connection after rollback failure",
  async () => {
    const database = {
      exec(sql) {
        if (sql === "COMMIT;") {
          throw new Error("Simulated commit failure.");
        }

        if (sql === "ROLLBACK;") {
          throw new Error("Simulated rollback failure.");
        }
      }
    };

    const adapter = { database };

    const manager =
      new DatabaseTransactionManager(
        adapter,
        { maxBeginRetries: 0 }
      );

    const started = deferred();
    const release = deferred();

    let queuedCallbackRan = false;

    const first = manager.runTransaction(
      async () => {
        started.resolve();
        await release.promise;
        return "first";
      }
    );

    await started.promise;

    const second = manager.runTransaction(
      async () => {
        queuedCallbackRan = true;
        return "second";
      }
    );

    release.resolve();

    await assert.rejects(
      () => first,
      /Simulated commit failure/
    );

    await assert.rejects(
      () => second,
      error =>
        error.code ===
        "DATABASE_TRANSACTION_MANAGER_UNAVAILABLE"
    );

    assert.equal(queuedCallbackRan, false);

    const stats = manager.getStats();

    assert.equal(stats.started, 1);
    assert.equal(stats.failed, 1);
    assert.equal(stats.rollbackFailed, 1);
    assert.equal(stats.unavailable, true);
    assert.equal(stats.pending, 0);
  }
);

await test(
  "Share quarantine state between managers for the same connection",
  async () => {
    const database = {
      exec(sql) {
        if (
          sql === "COMMIT;" ||
          sql === "ROLLBACK;"
        ) {
          throw new Error("Simulated transaction failure.");
        }
      }
    };

    const adapter = { database };

    const firstManager =
      new DatabaseTransactionManager(
        adapter,
        { maxBeginRetries: 0 }
      );

    const secondManager =
      new DatabaseTransactionManager(
        adapter,
        { maxBeginRetries: 0 }
      );

    await assert.rejects(
      () => firstManager.runTransaction(
        async () => "result"
      )
    );

    assert.equal(secondManager.isAvailable(), false);

    await assert.rejects(
      () => secondManager.runTransaction(
        async () => "must not run"
      ),
      error =>
        error.code ===
        "DATABASE_TRANSACTION_MANAGER_UNAVAILABLE"
    );
  }
);

await test(
  "Keep the connection available after a successful rollback",
  async () => {
    const database = {
      exec() {}
    };

    const manager =
      new DatabaseTransactionManager(
        { database },
        { maxBeginRetries: 0 }
      );

    await assert.rejects(
      () => manager.runTransaction(
        async () => {
          throw new Error("Expected callback failure.");
        }
      ),
      /Expected callback failure/
    );

    const stats = manager.getStats();

    assert.equal(stats.rolledBack, 1);
    assert.equal(stats.rollbackFailed, 0);
    assert.equal(stats.unavailable, false);
    assert.equal(stats.pending, 0);
  }
);

await test(
  "Do not quarantine a connection when transaction begin fails",
  async () => {
    const database = {
      exec(sql) {
        if (sql === "BEGIN IMMEDIATE;") {
          const error = new Error("Database is locked.");
          error.code = "SQLITE_BUSY";
          throw error;
        }
      }
    };

    const manager =
      new DatabaseTransactionManager(
        { database },
        {
          maxBeginRetries: 0
        }
      );

    await assert.rejects(
      () => manager.runTransaction(
        async () => "must not run"
      ),
      /Database is locked/
    );

    const stats = manager.getStats();

    assert.equal(stats.started, 0);
    assert.equal(stats.rollbackFailed, 0);
    assert.equal(stats.unavailable, false);
    assert.equal(stats.pending, 0);
  }
);

console.log("\nBALABASE FAILURE CONTAINMENT RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL FAILURE CONTAINMENT TESTS PASSED.");
}
