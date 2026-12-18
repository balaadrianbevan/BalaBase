
/*
 * BALABASE DATABASE STORAGE RUNTIME TESTS
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import os from "node:os";
import path from "node:path";

import {
  createDatabaseStorageRuntime
} from "./database-storage-runtime.js";

function createTemporaryDirectory(t) {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-db-runtime-")
  );

  t.after(() => {
    rmSync(directory, {
      recursive: true,
      force: true
    });
  });

  return directory;
}

test("1. creates the database runtime", async t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    databasePath: path.join(
      directory,
      "database.sqlite"
    )
  });

  t.after(() => runtime.close());

  assert.ok(runtime.database);
  assert.ok(runtime.provider);

  const status =
    await runtime.database.checkConnection();

  assert.equal(status.connected, true);
});

test("2. uses the configured provider ID", t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    providerId: "runtime-primary",
    databasePath: path.join(
      directory,
      "database.sqlite"
    )
  });

  t.after(() => runtime.close());

  assert.equal(
    runtime.providerId,
    "runtime-primary"
  );

  assert.equal(
    runtime.registry.get("runtime-primary"),
    runtime.provider
  );
});

test("3. reports the configured provider type", t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    providerType: "sqlite",
    databasePath: path.join(
      directory,
      "database.sqlite"
    )
  });

  t.after(() => runtime.close());

  assert.equal(runtime.providerType, "sqlite");
});

test("4. exposes provider capabilities honestly", t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    databasePath: path.join(
      directory,
      "database.sqlite"
    )
  });

  t.after(() => runtime.close());

  assert.equal(
    runtime.descriptor.capabilities.replication,
    false
  );

  assert.equal(
    runtime.descriptor.capabilities.sharding,
    false
  );
});

test("5. closes the provider only once", t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    databasePath: path.join(
      directory,
      "database.sqlite"
    )
  });

  assert.equal(runtime.close(), true);
  assert.equal(runtime.close(), false);
});

test("6. rejects unsupported providers", () => {
  assert.throws(
    () => createDatabaseStorageRuntime({
      providerType: "unsupported"
    }),
    error =>
      error.code === "UNSUPPORTED_STORAGE_PROVIDER"
  );
});

test("7. rejects invalid provider IDs", () => {
  assert.throws(
    () => createDatabaseStorageRuntime({
      providerId: "../invalid"
    }),
    error =>
      error.code === "INVALID_PROVIDER_ID"
  );
});

test("8. rejects invalid database paths", () => {
  assert.throws(
    () => createDatabaseStorageRuntime({
      databasePath: ""
    }),
    error =>
      error.code === "INVALID_DATABASE_PATH"
  );
});

console.log(
  "BALABASE DATABASE STORAGE RUNTIME TESTS"
);
  
