
/*
 * BALABASE STORAGE PROVIDER FACTORY
 * Version: 1.0.0
 *
 * Creates and registers configured storage providers.
 * SQLite is the initial supported provider.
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

export function createStorageProvider(options = {}) {
  const config =
    normalizeStorageProviderConfig(options);

  let provider = null;

  try {
    switch (config.providerType) {
      case "sqlite":
        provider = new SQLiteStorageAdapter({
          databasePath: config.databasePath
        });
        break;

      default:
        throw new StorageProviderFactoryError(
          "Unsupported storage provider.",
          "UNSUPPORTED_STORAGE_PROVIDER"
        );
    }

    const registry = new StorageProviderRegistry();

    const descriptor = registry.register(
      config.providerId,
      provider,
      {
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
      }
    );

    let closed = false;

    function close() {
      if (closed) {
        return false;
      }

      closed = true;
      provider.close();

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
        provider.close();
      } catch {
        // Preserve the original initialization error.
      }
    }

    if (
      error instanceof StorageProviderFactoryError
    ) {
      throw error;
    }

    throw new StorageProviderFactoryError(
      error.message || "Could not create storage provider.",
      "STORAGE_PROVIDER_INITIALIZATION_FAILED"
    );
  }
}
