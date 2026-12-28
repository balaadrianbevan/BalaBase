/*
 * BALABASE DATABASE STORAGE RUNTIME TESTS
 * Version: 1.1.0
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

function createExternalProvider() {
  const provider = {
    closed: false,
    async checkConnection() {
      return { connected: true };
    },
    close() {
      this.closed = true;
    }
  };

  for (const method of [
    "listCollections",
    "createCollection",
    "getCollection",
    "updateCollection",
    "deleteCollection",
    "listRecords",
    "createRecord",
    "getRecord",
    "updateRecord",
    "deleteRecord"
  ]) {
    provider[method] = async () => null;
  }

  return provider;
}

const externalMetadata = {
  name: "Injected Runtime Test Provider",
  version: "1.0.0",
  capabilities: {
    transactions: false,
    atomicBatch: false,
    replication: false,
    sharding: false,
    snapshots: false,
    durableWrites: false
  }
};

test("1. creates the default SQLite database runtime", async t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    databasePath: path.join(directory, "database.sqlite")
  });

  t.after(() => runtime.close());

  assert.ok(runtime.database);
  assert.ok(runtime.provider);

  const status = await runtime.database.checkConnection();

  assert.equal(status.connected, true);
});

test("2. uses the configured SQLite provider ID", t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    providerId: "runtime-primary",
    databasePath: path.join(directory, "database.sqlite")
  });

  t.after(() => runtime.close());

  assert.equal(runtime.providerId, "runtime-primary");
  assert.equal(runtime.registry.get("runtime-primary"), runtime.provider);
});

test("3. reports the configured provider type", t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    providerType: "sqlite",
    databasePath: path.join(directory, "database.sqlite")
  });

  t.after(() => runtime.close());

  assert.equal(runtime.providerType, "sqlite");
});

test("4. exposes provider capabilities honestly", t => {
  const directory = createTemporaryDirectory(t);

  const runtime = createDatabaseStorageRuntime({
    databasePath: path.join(directory, "database.sqlite")
  });

  t.after(() => runtime.close());

  assert.equal(runtime.descriptor.capabilities.replication, false);
  assert.equal(runtime.descriptor.capabilities.sharding, false);
  assert.equal(runtime.descriptor.capabilities.durableWrites, false);
});

test("5. composes a trusted injected external provider", async t => {
  const provider = createExternalProvider();

  const runtime = createDatabaseStorageRuntime({
    providerType: "postgres",
    providerId: "runtime-remote",
    providerFactories: {
      postgres: () => provider
    },
    providerMetadata: externalMetadata
  });

  t.after(() => runtime.close());

  assert.equal(runtime.providerType, "postgres");
  assert.equal(runtime.provider, provider);
  assert.equal(runtime.registry.get("runtime-remote"), provider);
  assert.equal(runtime.descriptor.name, "Injected Runtime Test Provider");

  const status = await runtime.database.checkConnection();
  assert.equal(status.connected, true);
});

test("6. closes an injected provider only once", async t => {
  const provider = createExternalProvider();

  const runtime = createDatabaseStorageRuntime({
    providerType: "postgres",
    providerFactories: {
      postgres: () => provider
    },
    providerMetadata: externalMetadata
  });

  assert.equal(await runtime.close(), true);
  assert.equal(await runtime.close(), false);
  assert.equal(provider.closed, true);
});

test("7. fails closed for an unregistered external provider", () => {
  assert.throws(
    () => createDatabaseStorageRuntime({
      providerType: "postgres"
    }),
    error => error.code === "PROVIDER_FACTORY_NOT_REGISTERED"
  );
});

test("8. rejects invalid provider IDs", () => {
  assert.throws(
    () => createDatabaseStorageRuntime({
      providerId: "../invalid"
    }),
    error => error.code === "INVALID_PROVIDER_ID"
  );
});

test("9. rejects invalid SQLite database paths", () => {
  assert.throws(
    () => createDatabaseStorageRuntime({
      databasePath: ""
    }),
    error => error.code === "INVALID_DATABASE_PATH"
  );
});

console.log("BALABASE DATABASE STORAGE RUNTIME TESTS");
