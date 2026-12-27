
/*
 * BALABASE DATABASE TRANSACTION PERFORMANCE BENCHMARK
 * Version: 1.0.0
 *
 * Measures transaction execution time and
 * approximate committed transactions per second.
 *
 * Results depend on the machine and runtime.
 * This benchmark does not establish production capacity.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import {
  createDatabaseStressHarness
} from "./database-stress-test-helpers.js";

const harness = await createDatabaseStressHarness();

try {
  const {
    adapter,
    manager,
    userId,
    projectId,
    collectionId
  } = harness;

  const transactionCount = 250;

  const startedAt = performance.now();

  const results = await Promise.all(
    Array.from(
      { length: transactionCount },
      (_, index) =>
        manager.runTransaction(async () => {
          return adapter.createRecord(
            userId,
            projectId,
            collectionId,
            {
              name: `Benchmark record ${index}`,
              sequence: index
            }
          );
        })
    )
  );

  const finishedAt = performance.now();

  const elapsedMs = finishedAt - startedAt;

  assert.equal(results.length, transactionCount);

  assert.ok(
    results.every(result => result.success),
    "Every benchmark transaction must commit."
  );

  const records = await adapter.listRecords(
    userId,
    projectId,
    collectionId
  );

  assert.equal(records.length, transactionCount);

  const transactionsPerSecond =
    elapsedMs > 0
      ? transactionCount / (elapsedMs / 1000)
      : 0;

  const stats = manager.getStats();

  assert.equal(stats.pending, 0);
  assert.equal(stats.pendingReads, 0);
  assert.equal(stats.pendingOperations, 0);
  assert.equal(stats.committed, transactionCount);
  assert.equal(stats.unavailable, false);

  console.log("\nBALABASE DATABASE BENCHMARK");
  console.log("--------------------------------");
  console.log(`Transactions: ${transactionCount}`);
  console.log(`Committed: ${records.length}`);
  console.log(`Elapsed: ${elapsedMs.toFixed(2)} ms`);
  console.log(
    `Approximate throughput: ${transactionsPerSecond.toFixed(2)} transactions/sec`
  );
  console.log(`Pending operations: ${stats.pendingOperations}`);
  console.log("--------------------------------");
  console.log("PASS: Benchmark completed successfully");
} finally {
  harness.close();
}
