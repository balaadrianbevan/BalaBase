
/*
 * BALABASE DATABASE TRANSACTION ATOMICITY STRESS TESTS
 * Version: 1.0.0
 *
 * Verifies that failed transactions roll back
 * all writes without leaving partial records.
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

  const failureCount = 20;
  const baselineStats = manager.getStats();

  const failures = await Promise.allSettled(
    Array.from(
      { length: failureCount },
      (_, index) =>
        manager.runTransaction(async () => {
          await adapter.createRecord(
            userId,
            projectId,
            collectionId,
            {
              name: `Must rollback ${index}`,
              sequence: index
            }
          );

          throw new Error(
            `Intentional rollback ${index}`
          );
        })
    )
  );

  assert.equal(failures.length, failureCount);

  assert.ok(
    failures.every(result => result.status === "rejected"),
    "Every intentionally failed transaction must reject."
  );

  const records = await adapter.listRecords(
    userId,
    projectId,
    collectionId
  );

  assert.equal(
    records.length,
    0,
    "No failed transaction may leave a record behind."
  );

  const stats = manager.getStats();

  assert.equal(stats.started - baselineStats.started, failureCount);
  assert.equal(stats.rolledBack - baselineStats.rolledBack, failureCount);
  assert.equal(stats.failed - baselineStats.failed, failureCount);
  assert.equal(stats.rollbackFailed, 0);
  assert.equal(stats.pending, 0);
  assert.equal(stats.pendingReads, 0);
  assert.equal(stats.unavailable, false);

  console.log("PASS: 20 intentionally failed transactions");
  console.log("PASS: All failed writes were rolled back");
  console.log("PASS: No partial records remain");
  console.log("PASS: Database connection remains available");
} finally {
  harness.close();
}
