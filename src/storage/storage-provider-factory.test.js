
/*
 * BALABASE STORAGE PROVIDER FACTORY TESTS
 * Version: 1.0.0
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
  createStorageProvider,
  StorageProviderFactoryError
} from "./storage-provider-factory.js";

function createTemporaryDirectory(t) {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-provider-")
  );

  t.after(() => {
    rmSync(directory, {
      recursive: true,
      force: true
    });
  });

  return directory;
}

test("1. creates a SQLite storage provider", t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    providerType: "sqlite",
    providerId: "test-primary",
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.ok(result.provider);
  assert.equal(result.providerId, "test-primary");
  assert.equal(result.config.providerType, "sqlite");

  result.close();
});

test("2. registers the created provider", t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(
    result.registry.has("sqlite-primary"),
    true
  );

  assert.equal(
    result.registry.get("sqlite-primary"),
    result.provider
  );

  result.close();
});

test("3. exposes provider metadata", t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(
    result.descriptor.name,
    "BalaBase SQLite Storage"
  );

  assert.equal(
    result.descriptor.capabilities.replication,
    false
  );

  assert.equal(
    result.descriptor.capabilities.sharding,
    false
  );

  result.close();
});

test("4. confirms the provider connection", async t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  const status =
    await result.provider.checkConnection();

  assert.equal(status.connected, true);

  result.close();
});

test("5. rejects unsupported provider types", () => {
  assert.throws(
    () => createStorageProvider({
      providerType: "unsupported"
    }),
    error =>
      error.code === "UNSUPPORTED_STORAGE_PROVIDER"
  );
});

test("6. rejects invalid provider IDs", () => {
  assert.throws(
    () => createStorageProvider({
      providerId: "../invalid"
    }),
    error => error.code === "INVALID_PROVIDER_ID"
  );
});

test("7. closes the provider only once", t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(result.close(), true);
  assert.equal(result.close(), false);
});

test("8. returns immutable factory results", t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(Object.isFrozen(result), true);

  result.close();
});
