
/*
 * BALABASE STORAGE PROVIDER REGISTRY TESTS
 * Version: 1.0.1
 *
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  StorageProviderRegistry,
  StorageProviderRegistryError
} from "./storage-provider-registry.js";

function createProvider() {
  const provider = {};

  const methods = [
    "listCollections",
    "createCollection",
    "getCollection",
    "updateCollection",
    "deleteCollection",
    "listRecords",
    "createRecord",
    "getRecord",
    "updateRecord",
    "deleteRecord",
    "checkConnection"
  ];

  for (const method of methods) {
    provider[method] = async () => null;
  }

  // Required transaction capability.
  provider.runInTransaction = async callback => {
    if (typeof callback !== "function") {
      throw new TypeError(
        "Transaction callback must be a function."
      );
    }

    return callback({
      adapter: provider
    });
  };

  return provider;
}

test("registers a valid storage provider", () => {
  const registry = new StorageProviderRegistry();
  const provider = createProvider();

  const descriptor = registry.register(
    "sqlite-primary",
    provider,
    {
      name: "Test SQLite",
      version: "1.0.0"
    }
  );

  assert.equal(descriptor.name, "Test SQLite");
  assert.equal(registry.size, 1);
});

test("retrieves a registered provider", () => {
  const registry = new StorageProviderRegistry();
  const provider = createProvider();

  registry.register("primary", provider);

  assert.equal(registry.get("primary"), provider);
});

test("returns null for an unknown provider", () => {
  const registry = new StorageProviderRegistry();

  assert.equal(registry.get("missing"), null);
});

test("detects registered providers", () => {
  const registry = new StorageProviderRegistry();

  registry.register("primary", createProvider());

  assert.equal(registry.has("primary"), true);
  assert.equal(registry.has("secondary"), false);
});

test("rejects duplicate provider IDs", () => {
  const registry = new StorageProviderRegistry();

  registry.register("primary", createProvider());

  assert.throws(
    () => registry.register(
      "primary",
      createProvider()
    ),
    {
      code: "PROVIDER_ALREADY_REGISTERED"
    }
  );
});

test("rejects invalid provider IDs", () => {
  const registry = new StorageProviderRegistry();

  assert.throws(
    () => registry.register(
      "../invalid",
      createProvider()
    ),
    {
      code: "INVALID_PROVIDER_ID"
    }
  );
});

test("lists provider metadata without exposing providers", () => {
  const registry = new StorageProviderRegistry();

  registry.register(
    "primary",
    createProvider(),
    {
      name: "Primary Provider",
      version: "1.0.0",
      capabilities: {
        transactions: true
      }
    }
  );

  const entries = registry.list();

  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "primary");
  assert.equal(
    entries[0].name,
    "Primary Provider"
  );

  assert.equal(
    Object.hasOwn(entries[0], "provider"),
    false
  );
});

test("returns provider descriptors", () => {
  const registry = new StorageProviderRegistry();

  registry.register(
    "primary",
    createProvider()
  );

  const descriptor =
    registry.getDescriptor("primary");

  assert.equal(descriptor.name, "Object");
});

test("unregisters a provider", () => {
  const registry = new StorageProviderRegistry();

  registry.register(
    "primary",
    createProvider()
  );

  assert.equal(
    registry.unregister("primary"),
    true
  );

  assert.equal(registry.has("primary"), false);

  assert.equal(
    registry.unregister("primary"),
    false
  );
});
