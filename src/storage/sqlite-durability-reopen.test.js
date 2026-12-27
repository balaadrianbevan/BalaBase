/*
 * BALABASE SQLITE DURABILITY REOPEN TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  configureSQLiteDurability
} from "./sqlite-durability-policy.js";

import {
  verifySQLiteDurability
} from "./sqlite-durability-verifier.js";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-durability-reopen-")
);

const databasePath = join(directory, "reopen.sqlite");

let database;
let passed = 0;

function test(name, callback) {
  callback();
  passed++;
  process.stdout.write(`PASS ${name}\n`);
}

try {
  database = new DatabaseSync(databasePath);

  const configuration =
    configureSQLiteDurability(database);

  test("configures the original connection", () => {
    assert.equal(configuration.verified, true);
    assert.equal(
      configuration.actual.journalMode,
      "DELETE"
    );
  });

  database.close();
  database = new DatabaseSync(databasePath);

  test("preserves DELETE journal mode after reopening", () => {
    const mode = String(
      database.prepare("PRAGMA journal_mode").get()
        .journal_mode
    ).toUpperCase();

    assert.equal(mode, "DELETE");
  });

  test("reapplies connection-specific settings", () => {
    configureSQLiteDurability(database);

    const result = verifySQLiteDurability(database);

    assert.equal(result.valid, true);
    assert.equal(result.actual.busyTimeout, 5000);
    assert.equal(result.actual.foreignKeys, true);
    assert.equal(result.actual.synchronousName, "FULL");
  });

  process.stdout.write(
    `\n${passed} durability reopen tests passed.\n`
  );
} finally {
  if (database) {
    database.close();
  }

  rmSync(directory, {
    recursive: true,
    force: true
  });
}
