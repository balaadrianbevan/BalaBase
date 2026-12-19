
/*
 * BALABASE SQLITE DURABILITY INTEGRATION TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  configureAdapterDurability
} from "./sqlite-durability-integration.js";

const database = new DatabaseSync(":memory:");

let pendingOperations = 0;
let passed = 0;

const adapter = {
  database,
  closed: false,

  transactionManager: {
    getStats() {
      return {
        pendingOperations,
        pending: pendingOperations
      };
    }
  }
};

function test(name, callback) {
  callback();
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}

try {
  test("configures an existing adapter", () => {
    const result = configureAdapterDurability(adapter);

    assert.equal(result.configured, true);
    assert.equal(result.verification.valid, true);
  });

  test("rejects configuration with pending operations", () => {
    pendingOperations = 1;

    assert.throws(
      () => configureAdapterDurability(adapter),
      /operations are pending/
    );

    pendingOperations = 0;
  });

  test("rejects a closed adapter", () => {
    adapter.closed = true;

    assert.throws(
      () => configureAdapterDurability(adapter),
      /closed SQLite adapter/
    );

    adapter.closed = false;
  });

  test("rejects an invalid adapter", () => {
    assert.throws(
      () => configureAdapterDurability({}),
      /valid BalaBase SQLite adapter/
    );
  });

  test("preserves successful verification details", () => {
    const result = configureAdapterDurability(adapter);

    assert.equal(result.verification.valid, true);
    assert.equal(result.configuration.verified, true);
    assert.equal(
      result.configuration.actual.synchronous,
      2
    );
  });

  process.stdout.write(
    `\n${passed} durability integration tests passed.\n`
  );
} finally {
  database.close();
}
