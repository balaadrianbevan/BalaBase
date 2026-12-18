
/*
 * BALABASE STORAGE TRANSACTION CONTRACT TESTS
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  StorageInterface
} from "./storage-interface.js";

import {
  StorageTransactionContractError,
  validateStorageTransactionProvider,
  runStorageTransaction
} from "./storage-transaction-contract.js";

function createProvider() {
  return {
    async runInTransaction(callback, options = {}) {
      return callback({
        transactionId: "test-transaction",
        options
      });
    }
  };
}

test("accepts a provider implementing transactions", () => {
  const result =
    validateStorageTransactionProvider(
      createProvider()
    );

  assert.equal(
    result.method,
    "runInTransaction"
  );

  assert.equal(result.asynchronous, true);
  assert.equal(result.callbackRequired, true);
  assert.equal(Object.isFrozen(result), true);
});

test("rejects a missing provider", () => {
  assert.throws(
    () => validateStorageTransactionProvider(null),
    {
      code: "INVALID_STORAGE_PROVIDER"
    }
  );
});

test("rejects a provider without transaction support", () => {
  assert.throws(
    () => validateStorageTransactionProvider({}),
    {
      code: "MISSING_TRANSACTION_METHOD"
    }
  );
});

test("rejects the unimplemented abstract interface method", () => {
  const provider = new StorageInterface();

  assert.throws(
    () => validateStorageTransactionProvider(provider),
    {
      code: "MISSING_TRANSACTION_METHOD"
    }
  );
});

test("rejects a non-function transaction method", () => {
  assert.throws(
    () => validateStorageTransactionProvider({
      runInTransaction: true
    }),
    {
      code: "MISSING_TRANSACTION_METHOD"
    }
  );
});

test("executes a provider transaction", async () => {
  const provider = createProvider();

  const result = await runStorageTransaction(
    provider,
    async transaction => ({
      success: true,
      transactionId: transaction.transactionId
    })
  );

  assert.deepEqual(result, {
    success: true,
    transactionId: "test-transaction"
  });
});

test("passes frozen options to the provider", async () => {
  let receivedOptions;

  const provider = {
    async runInTransaction(callback, options) {
      receivedOptions = options;

      return callback({
        transactionId: "options-test"
      });
    }
  };

  await runStorageTransaction(
    provider,
    async transaction => transaction.transactionId,
    {
      isolation: "serializable"
    }
  );

  assert.deepEqual(receivedOptions, {
    isolation: "serializable"
  });

  assert.equal(
    Object.isFrozen(receivedOptions),
    true
  );
});

test("rejects a missing callback", async () => {
  await assert.rejects(
    () => runStorageTransaction(
      createProvider(),
      null
    ),
    {
      code: "INVALID_TRANSACTION_CALLBACK"
    }
  );
});

test("rejects invalid transaction options", async () => {
  await assert.rejects(
    () => runStorageTransaction(
      createProvider(),
      async () => true,
      []
    ),
    {
      code: "INVALID_TRANSACTION_OPTIONS"
    }
  );
});

test("rejects providers returning a non-Promise result", async () => {
  const provider = {
    runInTransaction() {
      return true;
    }
  };

  await assert.rejects(
    () => runStorageTransaction(
      provider,
      async () => true
    ),
    {
      code: "INVALID_TRANSACTION_RESULT"
    }
  );
});

test("preserves provider transaction errors", async () => {
  const expectedError = new Error(
    "Transaction failed."
  );

  const provider = {
    async runInTransaction() {
      throw expectedError;
    }
  };

  await assert.rejects(
    () => runStorageTransaction(
      provider,
      async () => true
    ),
    error => error === expectedError
  );
});
