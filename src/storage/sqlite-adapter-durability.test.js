/*
 * BALABASE SQLITE ADAPTER DURABILITY TESTS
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
  join(tmpdir(), "balabase-adapter-durability-")
);

let passed = 0;

function test(name, callback) {
  callback();
  passed++;
  process.stdout.write(`PASS ${name}\n`);
}

let adapter;

try {
  const databasePath = join(directory, "adapter.sqlite");

  adapter = new SQLiteStorageAdapter({
    databasePath
  });

  test("verifies durability during startup", () => {
    assert.equal(
      adapter.durabilityVerification.valid,
      true
    );
  });

  test("uses DELETE journal mode", () => {
    assert.equal(
      adapter.durabilityConfiguration.actual.journalMode,
      "DELETE"
    );
  });

  test("uses FULL synchronous mode", () => {
    assert.equal(
      adapter.durabilityConfiguration.actual.synchronous,
      2
    );
  });

  test("enables foreign keys", () => {
    assert.equal(
      adapter.durabilityConfiguration.actual.foreignKeys,
      true
    );
  });

  test("reports healthy durability status", async () => {
    const result = await adapter.checkConnection();

    assert.equal(result.connected, true);
    assert.equal(result.durabilityReady, true);
    assert.equal(result.durability.valid, true);
  });

  test("rejects unsupported WAL configuration", () => {
    assert.throws(
      () => new SQLiteStorageAdapter({
        databasePath: join(directory, "invalid.sqlite"),
        journalMode: "WAL"
      }),
      /Only DELETE journal mode/
    );
  });

  process.stdout.write(
    `\n${passed} adapter durability tests passed.\n`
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
