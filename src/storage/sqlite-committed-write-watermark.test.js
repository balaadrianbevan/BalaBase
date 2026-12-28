/*
 * BALABASE SQLITE COMMITTED-WRITE WATERMARK TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";

const database = new DatabaseSync(":memory:");
let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log("PASS: " + name);
  } catch (error) {
    failed++;
    console.error("FAIL: " + name);
    console.error(error);
  }
}

try {
  const watermark = new SQLiteCommittedWriteWatermark(database);

  await test("Start at zero when no application writes exist", async () => {
    assert.deepEqual(watermark.read(), {
      sequence: 0,
      lastTransactionId: null,
      committedAt: null
    });
  });

  await test("Advance monotonically inside an open transaction", async () => {
    database.exec("BEGIN IMMEDIATE");
    const first = watermark.recordCommittedWrite({ transactionId: "tx-1" });
    assert.equal(first.sequence, 1);
    database.exec("COMMIT");
    assert.equal(watermark.read().sequence, 1);
  });

  await test("Roll back watermark changes with the application transaction", async () => {
    database.exec("BEGIN IMMEDIATE");
    watermark.recordCommittedWrite({ transactionId: "tx-rollback" });
    database.exec("ROLLBACK");
    assert.equal(watermark.read().sequence, 1);
    assert.equal(watermark.read().lastTransactionId, "tx-1");
  });

  await test("Reject invalid transaction identifiers", async () => {
    assert.throws(() => watermark.recordCommittedWrite({ transactionId: "" }), /transaction ID/);
    assert.throws(() => watermark.recordCommittedWrite({}), /transaction ID/);
  });

  await test("Reject an invalid database", async () => {
    assert.throws(() => new SQLiteCommittedWriteWatermark(null), /SQLite database/);
  });
} finally {
  database.close();
  console.log("\nPASSED: " + passed + "\nFAILED: " + failed);
  if (failed > 0) process.exitCode = 1;
}
