
/*
 * BALABASE SQLITE DURABILITY POLICY TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  configureSQLiteDurability
} from "./sqlite-durability-policy.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-durability-policy-")
);

let passed = 0;

function test(name, callback) {
  callback();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

try {
  const databasePath = join(directory, "durability.sqlite");
  const database = new DatabaseSync(databasePath);

  test("applies disk-backed durability policy", () => {
    const result = configureSQLiteDurability(database);

    assert.equal(result.verified, true);
    assert.equal(result.actual.journalMode, "DELETE");
    assert.equal(result.actual.synchronous, 2);
    assert.equal(result.actual.busyTimeout, 5000);
    assert.equal(result.actual.foreignKeys, true);
    assert.equal(result.memoryDatabase, false);
  });

  test("rejects unsupported journal modes", () => {
    assert.throws(
      () => configureSQLiteDurability(database, {
        journalMode: "WAL"
      }),
      /Only DELETE journal mode/
    );
  });

  test("rejects invalid timeout values", () => {
    assert.throws(
      () => configureSQLiteDurability(database, {
        busyTimeout: -1
      }),
      /Invalid SQLite busy timeout/
    );
  });

  test("rejects invalid synchronous settings", () => {
    assert.throws(
      () => configureSQLiteDurability(database, {
        synchronous: "UNKNOWN"
      }),
      /Unsupported SQLite synchronous/
    );
  });

  test("supports SQLite memory databases", () => {
    const memoryDatabase = new DatabaseSync(":memory:");

    try {
      const result = configureSQLiteDurability(memoryDatabase);

      assert.equal(result.verified, true);
      assert.equal(result.memoryDatabase, true);
      assert.equal(result.actual.journalMode, "MEMORY");
    } finally {
      memoryDatabase.close();
    }
  });

  database.close();

  process.stdout.write(
    `\n${passed} durability policy tests passed.\n`
  );
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
