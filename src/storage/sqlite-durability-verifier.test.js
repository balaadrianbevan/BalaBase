
/*
 * BALABASE SQLITE DURABILITY VERIFIER TESTS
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

const database = new DatabaseSync(":memory:");
let passed = 0;

function test(name, callback) {
  callback();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

try {
  configureSQLiteDurability(database);

  test("accepts correctly configured database", () => {
    const result = verifySQLiteDurability(database);

    assert.equal(result.valid, true);
    assert.deepEqual(result.failures, []);
    assert.equal(result.actual.synchronousName, "FULL");
    assert.equal(result.actual.foreignKeys, true);
  });

  test("detects synchronous mismatch", () => {
    const result = verifySQLiteDurability(database, {
      synchronous: "NORMAL"
    });

    assert.equal(result.valid, false);
    assert.ok(result.failures.includes("synchronous"));
  });

  test("detects timeout mismatch", () => {
    const result = verifySQLiteDurability(database, {
      busyTimeout: 1000
    });

    assert.equal(result.valid, false);
    assert.ok(result.failures.includes("busy_timeout"));
  });

  test("detects foreign-key mismatch", () => {
    database.exec("PRAGMA foreign_keys = OFF");

    const result = verifySQLiteDurability(database);

    assert.equal(result.valid, false);
    assert.ok(result.failures.includes("foreign_keys"));
  });

  test("returns a timestamp for each verification", () => {
    const result = verifySQLiteDurability(database);

    assert.equal(typeof result.checkedAt, "string");
    assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  });

  process.stdout.write(
    `\n${passed} durability verifier tests passed.\n`
  );
} finally {
  database.close();
}
