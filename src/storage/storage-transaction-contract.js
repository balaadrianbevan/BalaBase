
/*
 * BALABASE STORAGE TRANSACTION CONTRACT
 * Version: 1.0.0
 *
 * Defines a provider-independent transaction interface.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  StorageInterface
} from "./storage-interface.js";

export class StorageTransactionContractError extends Error {
  constructor(
    message,
    code = "INVALID_STORAGE_TRANSACTION"
  ) {
    super(message);
    this.name = "StorageTransactionContractError";
    this.code = code;
  }
}

function isPlainObject(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return (
    prototype === Object.prototype ||
    prototype === null
  );
}

export function validateStorageTransactionProvider(provider) {
  if (
    !provider ||
    typeof provider !== "object" ||
    Array.isArray(provider)
  ) {
    throw new StorageTransactionContractError(
      "A storage provider object is required.",
      "INVALID_STORAGE_PROVIDER"
    );
  }

  const method = provider.runInTransaction;

  if (
    typeof method !== "function" ||
    method === StorageInterface.prototype.runInTransaction
  ) {
    throw new StorageTransactionContractError(
      "The provider must implement runInTransaction().",
      "MISSING_TRANSACTION_METHOD"
    );
  }

  return Object.freeze({
    method: "runInTransaction",
    asynchronous: true,
    callbackRequired: true
  });
}

export async function runStorageTransaction(
  provider,
  callback,
  options = {}
) {
  validateStorageTransactionProvider(provider);

  if (typeof callback !== "function") {
    throw new StorageTransactionContractError(
      "A transaction callback is required.",
      "INVALID_TRANSACTION_CALLBACK"
    );
  }

  if (!isPlainObject(options)) {
    throw new StorageTransactionContractError(
      "Transaction options must be a plain object.",
      "INVALID_TRANSACTION_OPTIONS"
    );
  }

  const safeOptions = Object.freeze({
    ...options
  });

  let result;

  try {
    result = provider.runInTransaction(
      callback,
      safeOptions
    );
  } catch (error) {
    throw error;
  }

  if (
    !result ||
    typeof result.then !== "function"
  ) {
    throw new StorageTransactionContractError(
      "runInTransaction() must return a Promise.",
      "INVALID_TRANSACTION_RESULT"
    );
  }

  return await result;
}
