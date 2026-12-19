/*
 * BALABASE SQLITE DURABILITY TRANSACTION RECOVERY TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { SQLiteStorageAdapter } from "./sqlite-adapter.js";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-transaction-recovery-")
);

const databasePath = join(directory, "transactions.sqlite");

let adapter;
let passed = 0;
let collectionId;
let committedId;
let rolledBackId;

function test(name, callback) {
  return callback().then(() => {
    passed++;
    process.stdout.write(`PASS ${name}\n`);
  });
}

try {
  adapter = new SQLiteStorageAdapter({
    databasePath
  });

  const collection = await adapter.createCollection(
    "transaction-user",
    "transaction-project",
    {
      name: "transaction_records",
      fields: [
        { name: "message", type: "string" }
      ]
    }
  );

  collectionId = collection.id;

  await test("commits a transaction", async () => {
    const transaction = await adapter.runInTransaction(
      async () => {
        return adapter.createRecord(
          "transaction-user",
          "transaction-project",
          collectionId,
          {
            message: "Committed record"
          }
        );
      }
    );

    committedId = transaction.result.id;

    assert.ok(committedId);
  });

  await test("rolls back a failed transaction", async () => {
    await assert.rejects(
      adapter.runInTransaction(async () => {
        const record = await adapter.createRecord(
          "transaction-user",
          "transaction-project",
          collectionId,
          {
            message: "This record must not persist"
          }
        );

        rolledBackId = record.id;

        throw new Error("Intentional rollback test");
      }),
      /Intentional rollback test/
    );

    assert.ok(rolledBackId);
  });

  adapter.close();
  adapter = null;

  adapter = new SQLiteStorageAdapter({
    databasePath
  });

  await test("preserves committed records after reopening", async () => {
    const record = await adapter.getRecord(
      "transaction-user",
      "transaction-project",
      collectionId,
      committedId
    );

    assert.ok(record);
    assert.equal(record.message, "Committed record");
  });

  await test("does not restore rolled-back records", async () => {
    const record = await adapter.getRecord(
      "transaction-user",
      "transaction-project",
      collectionId,
      rolledBackId
    );

    assert.equal(record, null);
  });

  process.stdout.write(
    `\n${passed} transaction recovery tests passed.\n`
  );
} finally {
  if (adapter && !adapter.closed) {
    adapter.close();
  }

  rmSync(directory, {
    recursive: true,
    force: true
  });
}
