/*
 * BALABASE SQLITE DURABILITY HEALTH TESTS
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
  join(tmpdir(), "balabase-durability-health-")
);

const databasePath = join(directory, "health.sqlite");

let adapter;
let passed = 0;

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

  await test("reports healthy connection initially", async () => {
    const result = await adapter.checkConnection();

    assert.equal(result.connected, true);
    assert.equal(result.durabilityReady, true);
    assert.equal(result.durability.valid, true);
  });

  await test("detects disabled foreign keys", async () => {
    adapter.database.exec(
      "PRAGMA foreign_keys = OFF;"
    );

    const result = await adapter.checkConnection();

    assert.equal(result.connected, true);
    assert.equal(result.durabilityReady, false);
    assert.equal(result.durability.valid, false);

    assert.ok(
      result.durability.failures.includes("foreign_keys")
    );
  });

  await test("detects restored foreign-key configuration", async () => {
    adapter.database.exec(
      "PRAGMA foreign_keys = ON;"
    );

    const result = await adapter.checkConnection();

    assert.equal(result.durabilityReady, true);
    assert.equal(result.durability.valid, true);
  });

  adapter.close();

  await test("reports a closed connection as unhealthy", async () => {
    const result = await adapter.checkConnection();

    assert.equal(result.connected, false);
    assert.equal(result.durabilityReady, false);
  });

  process.stdout.write(
    `\n${passed} durability health tests passed.\n`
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
