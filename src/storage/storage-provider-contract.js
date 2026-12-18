
/*
 * BALABASE STORAGE PROVIDER CONTRACT
 * Version: 1.1.0
 *
 * Defines the standard requirements and declared
 * capabilities for independent storage providers.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  validateStorageTransactionProvider
} from "./storage-transaction-contract.js";

const REQUIRED_METHODS = Object.freeze([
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
]);

const CAPABILITY_NAMES = Object.freeze([
  "transactions",
  "atomicBatch",
  "replication",
  "sharding",
  "snapshots",
  "durableWrites"
]);

export class StorageProviderContractError extends Error {
  constructor(
    message,
    code = "INVALID_STORAGE_PROVIDER"
  ) {
    super(message);
    this.name = "StorageProviderContractError";
    this.code = code;
  }
}

export function normalizeStorageCapabilities(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new StorageProviderContractError(
      "Storage capabilities must be an object.",
      "INVALID_CAPABILITIES"
    );
  }

  for (const key of Object.keys(input)) {
    if (!CAPABILITY_NAMES.includes(key)) {
      throw new StorageProviderContractError(
        `Unknown storage capability: ${key}`,
        "UNKNOWN_CAPABILITY"
      );
    }

    if (typeof input[key] !== "boolean") {
      throw new StorageProviderContractError(
        `Storage capability ${key} must be boolean.`,
        "INVALID_CAPABILITY_VALUE"
      );
    }
  }

  const result = {};

  for (const name of CAPABILITY_NAMES) {
    result[name] = input[name] === true;
  }

  return Object.freeze(result);
}

export function validateStorageProvider(
  provider,
  options = {}
) {
  if (
    !provider ||
    typeof provider !== "object" ||
    Array.isArray(provider)
  ) {
    throw new StorageProviderContractError(
      "A storage provider object is required."
    );
  }

  const missing = REQUIRED_METHODS.filter(
    method => typeof provider[method] !== "function"
  );

  if (missing.length > 0) {
    throw new StorageProviderContractError(
      `Storage provider is missing methods: ${missing.join(", ")}`,
      "MISSING_PROVIDER_METHODS"
    );
  }

  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options)
  ) {
    throw new StorageProviderContractError(
      "Provider metadata must be an object.",
      "INVALID_PROVIDER_METADATA"
    );
  }

  const name =
    options.name ??
    provider.constructor?.name ??
    "Unknown Storage Provider";

  const version = options.version ?? "1.0.0";

  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 128
  ) {
    throw new StorageProviderContractError(
      "A valid provider name is required.",
      "INVALID_PROVIDER_NAME"
    );
  }

  if (
    typeof version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(version)
  ) {
    throw new StorageProviderContractError(
      "Provider version must use semantic version format.",
      "INVALID_PROVIDER_VERSION"
    );
  }

  const declaredCapabilities =
    options.capabilities ??
    provider.capabilities ??
    {};

  const capabilities =
    normalizeStorageCapabilities(
      declaredCapabilities
    );

  if (capabilities.transactions) {
    try {
      validateStorageTransactionProvider(provider);
    } catch (error) {
      throw new StorageProviderContractError(
        error.message,
        "INVALID_TRANSACTION_PROVIDER"
      );
    }
  }

  return Object.freeze({
    name: name.trim(),
    version,
    capabilities
  });
}

export function getRequiredStorageMethods() {
  return [...REQUIRED_METHODS];
}

export function getStorageCapabilityNames() {
  return [...CAPABILITY_NAMES];
}
