/*
 * BALABASE SQLITE DURABILITY PERSISTENCE TESTS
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
  join(tmpdir(), "balabase-persistence-")
);

const databasePath = join(directory, "persistent.sqlite");

let adapter;
let passed = 0;
let collectionId;
let recordId;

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

  await test("creates a persistent collection", async () => {
    const collection = await adapter.createCollection(
      "durability-user",
      "durability-project",
      {
        name: "durability_records",
        description: "Persistence verification",
        fields: [
          { name: "message", type: "string" }
        ]
      }
    );

    collectionId = collection.id;

    assert.ok(collectionId);
  });

  await test("writes a persistent record", async () => {
    const record = await adapter.createRecord(
      "durability-user",
      "durability-project",
      collectionId,
      {
        message: "BalaBase persistence verification"
      }
    );

    recordId = record.id;

    assert.ok(recordId);
  });

  adapter.close();
  adapter = null;

  adapter = new SQLiteStorageAdapter({
    databasePath
  });

  await test("recovers the collection after reopening", async () => {
    const collection = await adapter.getCollection(
      "durability-user",
      "durability-project",
      collectionId
    );

    assert.ok(collection);
    assert.equal(
      collection.name,
      "durability_records"
    );
  });

  await test("recovers the record after reopening", async () => {
    const record = await adapter.getRecord(
      "durability-user",
      "durability-project",
      collectionId,
      recordId
    );

    assert.ok(record);
    assert.equal(
      record.message,
      "BalaBase persistence verification"
    );
  });

  process.stdout.write(
    `\n${passed} persistence tests passed.\n`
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
