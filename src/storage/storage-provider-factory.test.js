/*
 * BALABASE STORAGE PROVIDER FACTORY TESTS
 * Version: 1.1.0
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

function createExternalProvider() {
  const provider = {
    closed: false,
    async checkConnection() {
      return { connected: true, provider: "test" };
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
  name: "Injected Test Provider",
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

test("1. creates a SQLite storage provider", async t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    providerType: "sqlite",
    providerId: "test-primary",
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.ok(result.provider);
  assert.equal(result.providerId, "test-primary");
  assert.equal(result.config.providerType, "sqlite");

  await result.close();
});

test("2. registers the created SQLite provider", async t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(result.registry.has("sqlite-primary"), true);
  assert.equal(result.registry.get("sqlite-primary"), result.provider);

  await result.close();
});

test("3. exposes SQLite capabilities honestly", async t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(result.descriptor.name, "BalaBase SQLite Storage");
  assert.equal(result.descriptor.capabilities.replication, false);
  assert.equal(result.descriptor.capabilities.sharding, false);
  assert.equal(result.descriptor.capabilities.durableWrites, false);

  await result.close();
});

test("4. confirms the SQLite provider connection", async t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  const status = await result.provider.checkConnection();

  assert.equal(status.connected, true);

  await result.close();
});

test("5. creates an explicitly injected external provider", async () => {
  const provider = createExternalProvider();

  const result = createStorageProvider({
    providerType: "postgres",
    providerId: "remote-primary",
    providerFactories: {
      postgres: () => provider
    },
    providerMetadata: externalMetadata
  });

  assert.equal(result.provider, provider);
  assert.equal(result.providerId, "remote-primary");
  assert.equal(result.descriptor.name, "Injected Test Provider");
  assert.equal((await result.provider.checkConnection()).connected, true);

  await result.close();
  assert.equal(provider.closed, true);
});

test("6. fails closed when an external provider factory is not registered", () => {
  assert.throws(
    () => createStorageProvider({
      providerType: "postgres"
    }),
    error => error.code === "PROVIDER_FACTORY_NOT_REGISTERED"
  );
});

test("7. requires explicit metadata before creating an external provider", () => {
  const provider = createExternalProvider();
  let factoryCalled = false;

  assert.throws(
    () => createStorageProvider({
      providerType: "postgres",
      providerFactories: {
        postgres: () => {
          factoryCalled = true;
          return provider;
        }
      }
    }),
    error => error.code === "PROVIDER_METADATA_REQUIRED"
  );

  assert.equal(factoryCalled, false);
  assert.equal(provider.closed, false);
});

test("8. rejects asynchronous provider factories in the synchronous runtime", () => {
  assert.throws(
    () => createStorageProvider({
      providerType: "postgres",
      providerFactories: {
        postgres: async () => createExternalProvider()
      },
      providerMetadata: externalMetadata
    }),
    error => error.code === "INVALID_PROVIDER_FACTORY_RESULT"
  );
});

test("9. rejects invalid provider IDs", () => {
  assert.throws(
    () => createStorageProvider({
      providerId: "../invalid"
    }),
    error => error.code === "INVALID_PROVIDER_ID"
  );
});

test("10. closes the SQLite provider only once", async t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(await result.close(), true);
  assert.equal(await result.close(), false);
});

test("11. returns immutable factory results", async t => {
  const directory = createTemporaryDirectory(t);

  const result = createStorageProvider({
    databasePath: path.join(directory, "database.sqlite")
  });

  assert.equal(Object.isFrozen(result), true);

  await result.close();
});
