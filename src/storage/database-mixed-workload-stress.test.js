
/*
 * BALABASE DATABASE MIXED WORKLOAD STRESS TESTS
 * Version: 1.0.0
 *
 * Tests concurrent reads and writes through
 * the shared database operation queue.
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

  const writeCount = 40;
  const readCount = 40;

  const writeTasks = Array.from(
    { length: writeCount },
    (_, index) =>
      manager.runTransaction(async () => {
        return adapter.createRecord(
          userId,
          projectId,
          collectionId,
          {
            name: `Mixed workload ${index}`,
            sequence: index
          }
        );
      })
  );

  const readTasks = Array.from(
    { length: readCount },
    () =>
      manager.runReadOperation(async () => {
        return adapter.listRecords(
          userId,
          projectId,
          collectionId
        );
      })
  );

  const results = await Promise.all([
    ...writeTasks,
    ...readTasks
  ]);

  const writeResults = results.slice(0, writeCount);
  const readResults = results.slice(writeCount);

  assert.equal(writeResults.length, writeCount);
  assert.equal(readResults.length, readCount);

  assert.ok(
    writeResults.every(result => result.success),
    "All write transactions should succeed."
  );

  assert.ok(
    readResults.every(Array.isArray),
    "Every read should return an array."
  );

  const records = await adapter.listRecords(
    userId,
    projectId,
    collectionId
  );

  assert.equal(records.length, writeCount);

  const stats = manager.getStats();

  assert.equal(stats.pending, 0);
  assert.equal(stats.pendingReads, 0);
  assert.equal(stats.pendingOperations, 0);
  assert.equal(stats.unavailable, false);

  console.log("PASS: 40 concurrent write requests");
  console.log("PASS: 40 concurrent read requests");
  console.log("PASS: Shared operation queue recovered");
  console.log("PASS: All pending operations completed");
} finally {
  harness.close();
}
