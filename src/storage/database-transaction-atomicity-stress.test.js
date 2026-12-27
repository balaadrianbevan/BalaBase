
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
  const baseline = manager.getStats();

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

  assert.equal(
    stats.started - baseline.started,
    failureCount,
    "Every stress transaction must begin."
  );
  assert.equal(
    stats.rolledBack - baseline.rolledBack,
    failureCount,
    "Every failed stress transaction must roll back."
  );
  assert.equal(
    stats.failed - baseline.failed,
    failureCount,
    "Every intentionally failed stress transaction must be counted."
  );
  assert.equal(
    stats.rollbackFailed - baseline.rollbackFailed,
    0,
    "No rollback operation may fail."
  );
  assert.equal(stats.pending, baseline.pending);
  assert.equal(stats.pendingReads, baseline.pendingReads);
  assert.equal(stats.unavailable, false);

  console.log("PASS: 20 intentionally failed transactions");
  console.log("PASS: All failed writes were rolled back");
  console.log("PASS: No partial records remain");
  console.log("PASS: Database connection remains available");
} finally {
  harness.close();
}
