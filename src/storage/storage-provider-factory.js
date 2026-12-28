/*
 * BALABASE STORAGE PROVIDER FACTORY
 * Version: 1.1.0
 *
 * Creates and registers configured storage providers.
 * SQLite is built in. Additional providers must be explicitly
 * injected by trusted application composition; no dynamic imports,
 * credential discovery, or implicit network connections are used.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  SQLiteStorageAdapter
} from "./sqlite-adapter.js";

import {
  StorageProviderRegistry
} from "./storage-provider-registry.js";

import {
  normalizeStorageProviderConfig
} from "./storage-provider-config.js";

export class StorageProviderFactoryError extends Error {
  constructor(message, code = "STORAGE_FACTORY_ERROR") {
    super(message);
    this.name = "StorageProviderFactoryError";
    this.code = code;
  }
}

function validateProviderFactories(providerFactories) {
  if (
    providerFactories === undefined ||
    providerFactories === null
  ) {
    return {};
  }

  if (
    typeof providerFactories !== "object" ||
    Array.isArray(providerFactories)
  ) {
    throw new StorageProviderFactoryError(
      "Provider factories must be supplied as an object.",
      "INVALID_PROVIDER_FACTORIES"
    );
  }

  return providerFactories;
}

async function closeProvider(provider) {
  if (typeof provider?.close !== "function") {
    return false;
  }

  await provider.close();
  return true;
}

export function createStorageProvider(options = {}) {
  const config =
    normalizeStorageProviderConfig(options);

  const providerFactories =
    validateProviderFactories(options.providerFactories);

  let provider = null;
  let metadata = null;

  try {
    if (config.providerType === "sqlite") {
      provider = new SQLiteStorageAdapter({
        databasePath: config.databasePath
      });

      metadata = {
        name: "BalaBase SQLite Storage",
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
    } else {
      if (
        !Object.hasOwn(providerFactories, config.providerType) ||
        typeof providerFactories[config.providerType] !== "function"
      ) {
        throw new StorageProviderFactoryError(
          `No trusted factory is registered for provider type: ${config.providerType}.`,
          "PROVIDER_FACTORY_NOT_REGISTERED"
        );
      }

      if (
        !options.providerMetadata ||
        typeof options.providerMetadata !== "object" ||
        Array.isArray(options.providerMetadata)
      ) {
        throw new StorageProviderFactoryError(
          "Explicit metadata is required for an injected storage provider.",
          "PROVIDER_METADATA_REQUIRED"
        );
      }

      provider = providerFactories[config.providerType](config);
      metadata = options.providerMetadata;

      if (
        !provider ||
        typeof provider !== "object" ||
        typeof provider.then === "function"
      ) {
        throw new StorageProviderFactoryError(
          "A provider factory must synchronously return a provider object.",
          "INVALID_PROVIDER_FACTORY_RESULT"
        );
      }
    }

    const registry = new StorageProviderRegistry();

    const descriptor = registry.register(
      config.providerId,
      provider,
      metadata
    );

    let closed = false;

    async function close() {
      if (closed) {
        return false;
      }

      closed = true;
      await closeProvider(provider);

      return true;
    }

    return Object.freeze({
      provider,
      registry,
      config,
      providerId: config.providerId,
      descriptor,
      close
    });
  } catch (error) {
    if (provider) {
      try {
        const closing = closeProvider(provider);
        closing.catch(() => {
          // Preserve the original initialization error.
        });
      } catch {
        // Preserve the original initialization error.
      }
    }

    if (error instanceof StorageProviderFactoryError) {
      throw error;
    }

    throw new StorageProviderFactoryError(
      error.message || "Could not create storage provider.",
      "STORAGE_PROVIDER_INITIALIZATION_FAILED"
    );
  }
}
