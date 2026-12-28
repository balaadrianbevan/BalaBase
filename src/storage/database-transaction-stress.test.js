
/*
 * BALABASE DATABASE TRANSACTION STRESS TESTS
 * Version: 1.0.0
 *
 * Tests 100 concurrently submitted transactions,
 * committed records and transaction accounting.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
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

  const transactionCount = 100;
  const baseline = manager.getStats();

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
              name: `Stress record ${index}`,
              sequence: index
            }
          );
        })
    )
  );

  assert.equal(results.length, transactionCount);

  assert.ok(
    results.every(result => result.success),
    "Every transaction should commit successfully."
  );

  const records = await adapter.listRecords(
    userId,
    projectId,
    collectionId
  );

  assert.equal(
    records.length,
    transactionCount,
    "Every committed record should exist."
  );

  const sequences = new Set(
    records.map(record => record.sequence)
  );

  assert.equal(
    sequences.size,
    transactionCount,
    "No duplicate sequence values should exist."
  );

  const stats = manager.getStats();

  assert.equal(stats.pending, 0);
  assert.equal(stats.pendingReads, 0);
  assert.equal(stats.pendingOperations, 0);
  assert.equal(
    stats.started - baseline.started,
    transactionCount,
    "Every submitted stress transaction must begin."
  );
  assert.equal(
    stats.committed - baseline.committed,
    transactionCount,
    "Every submitted stress transaction must commit."
  );
  assert.equal(stats.failed, baseline.failed);
  assert.equal(stats.rolledBack, baseline.rolledBack);
  assert.equal(stats.rollbackFailed, baseline.rollbackFailed);
  assert.equal(stats.unavailable, false);

  console.log("PASS: 100 concurrent transaction requests");
  console.log("PASS: All 100 records committed");
  console.log("PASS: No duplicate sequence values");
  console.log("PASS: No pending database operations");
} finally {
  harness.close();
}
