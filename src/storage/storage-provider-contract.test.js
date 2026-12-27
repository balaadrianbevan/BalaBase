
/*
 * BALABASE STORAGE PROVIDER CONTRACT TESTS
 * Version: 1.1.0
 *
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  StorageInterface
} from "./storage-interface.js";

import {
  validateStorageProvider,
  normalizeStorageCapabilities,
  StorageProviderContractError,
  getRequiredStorageMethods
} from "./storage-provider-contract.js";

function createProvider(options = {}) {
  const provider = {};

  for (const method of getRequiredStorageMethods()) {
    provider[method] = async () => null;
  }

  if (options.transactions === true) {
    provider.runInTransaction = async callback => {
      return callback({
        transactionId: "test-provider-transaction"
      });
    };
  }

  return provider;
}

test("accepts a complete storage provider", () => {
  const provider = createProvider();

  const descriptor =
    validateStorageProvider(provider);

  assert.equal(descriptor.name, "Object");
  assert.equal(descriptor.version, "1.0.0");
});

test("rejects a missing storage provider", () => {
  assert.throws(
    () => validateStorageProvider(null),
    {
      code: "INVALID_STORAGE_PROVIDER"
    }
  );
});

test("rejects providers missing required methods", () => {
  const provider = createProvider();

  delete provider.createRecord;

  assert.throws(
    () => validateStorageProvider(provider),
    {
      code: "MISSING_PROVIDER_METHODS"
    }
  );
});

test("defaults undeclared capabilities to false", () => {
  const provider = createProvider();

  const descriptor =
    validateStorageProvider(provider);

  assert.equal(
    descriptor.capabilities.transactions,
    false
  );

  assert.equal(
    descriptor.capabilities.replication,
    false
  );

  assert.equal(
    descriptor.capabilities.sharding,
    false
  );
});

test("accepts explicitly declared capabilities", () => {
  const provider = createProvider({
    transactions: true
  });

  const descriptor =
    validateStorageProvider(provider, {
      name: "Test Provider",
      version: "1.2.0",
      capabilities: {
        transactions: true,
        durableWrites: true
      }
    });

  assert.equal(
    descriptor.capabilities.transactions,
    true
  );

  assert.equal(
    descriptor.capabilities.durableWrites,
    true
  );

  assert.equal(
    descriptor.capabilities.replication,
    false
  );
});

test("rejects transaction capability without implementation", () => {
  const provider = createProvider();

  assert.throws(
    () => validateStorageProvider(provider, {
      capabilities: {
        transactions: true
      }
    }),
    {
      code: "INVALID_TRANSACTION_PROVIDER"
    }
  );
});

test("accepts a provider with transaction implementation", () => {
  const provider = createProvider({
    transactions: true
  });

  const descriptor =
    validateStorageProvider(provider, {
      capabilities: {
        transactions: true
      }
    });

  assert.equal(
    descriptor.capabilities.transactions,
    true
  );
});

test("rejects unknown capabilities", () => {
  assert.throws(
    () => normalizeStorageCapabilities({
      unlimitedScale: true
    }),
    {
      code: "UNKNOWN_CAPABILITY"
    }
  );
});

test("rejects non-boolean capability values", () => {
  assert.throws(
    () => normalizeStorageCapabilities({
      replication: "yes"
    }),
    {
      code: "INVALID_CAPABILITY_VALUE"
    }
  );
});

test("rejects invalid provider versions", () => {
  const provider = createProvider();

  assert.throws(
    () => validateStorageProvider(provider, {
      version: "version-one"
    }),
    {
      code: "INVALID_PROVIDER_VERSION"
    }
  );
});

test("freezes returned capability metadata", () => {
  const descriptor =
    validateStorageProvider(createProvider());

  assert.equal(
    Object.isFrozen(descriptor),
    true
  );

  assert.equal(
    Object.isFrozen(descriptor.capabilities),
    true
  );
});

test("rejects the inherited abstract transaction method", () => {
  class IncompleteProvider extends StorageInterface {
    async listCollections() {}
    async createCollection() {}
    async getCollection() {}
    async updateCollection() {}
    async deleteCollection() {}
    async listRecords() {}
    async createRecord() {}
    async getRecord() {}
    async updateRecord() {}
    async deleteRecord() {}
    async checkConnection() {}
  }

  const provider = new IncompleteProvider();

  assert.throws(
    () => validateStorageProvider(provider, {
      capabilities: {
        transactions: true
      }
    }),
    {
      code: "INVALID_TRANSACTION_PROVIDER"
    }
  );
});
