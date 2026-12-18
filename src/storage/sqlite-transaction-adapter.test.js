
/*
 * BALABASE SQLITE TRANSACTION ADAPTER TESTS
 * Version: 1.0.0
 *
 * Tests transaction creation, commit, rollback,
 * connection checks and lock-error recognition.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  SQLiteTransactionAdapter
} from "./sqlite-transaction-adapter.js";

test("Reject an invalid database connection", () => {
  assert.throws(
    () => new SQLiteTransactionAdapter(null),
    /valid SQLite database connection/
  );
});

test("Begin and commit a transaction", () => {
  const database = new DatabaseSync(":memory:");

  try {
    const adapter = new SQLiteTransactionAdapter(database);

    database.exec(`
      CREATE TABLE transaction_test (
        id INTEGER PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    adapter.begin();

    database.prepare(`
      INSERT INTO transaction_test (value)
      VALUES (?)
    `).run("committed");

    adapter.commit();

    const row = database.prepare(`
      SELECT value
      FROM transaction_test
      WHERE id = 1
    `).get();

    assert.equal(row.value, "committed");
  } finally {
    database.close();
  }
});

test("Roll back uncommitted changes", () => {
  const database = new DatabaseSync(":memory:");

  try {
    const adapter = new SQLiteTransactionAdapter(database);

    database.exec(`
      CREATE TABLE transaction_test (
        id INTEGER PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    adapter.begin();

    database.prepare(`
      INSERT INTO transaction_test (value)
      VALUES (?)
    `).run("must-not-persist");

    adapter.rollback();

    const row = database.prepare(`
      SELECT value
      FROM transaction_test
      WHERE id = 1
    `).get();

    assert.equal(row, undefined);
  } finally {
    database.close();
  }
});

test("Recognize SQLite busy and locked errors", () => {
  const database = new DatabaseSync(":memory:");

  try {
    const adapter = new SQLiteTransactionAdapter(database);

    assert.equal(
      adapter.isBusyError({
        code: "SQLITE_BUSY"
      }),
      true
    );

    assert.equal(
      adapter.isBusyError({
        code: "SQLITE_LOCKED"
      }),
      true
    );

    assert.equal(
      adapter.isBusyError({
        message: "database is locked"
      }),
      true
    );

    assert.equal(
      adapter.isBusyError({
        message: "Invalid input"
      }),
      false
    );
  } finally {
    database.close();
  }
});

test("Check database connection", () => {
  const database = new DatabaseSync(":memory:");

  try {
    const adapter = new SQLiteTransactionAdapter(database);

    assert.deepEqual(
      adapter.checkConnection(),
      { connected: true }
    );
  } finally {
    database.close();
  }
});
