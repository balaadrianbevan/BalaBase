
/*
 * BALABASE DATABASE STORAGE RUNTIME
 * Version: 1.0.0
 *
 * Connects the database engine to the
 * configured storage-provider factory.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  createStorageProvider
} from "../storage/storage-provider-factory.js";

import {
  BalaBaseDatabase
} from "../core/database.js";

export function createDatabaseStorageRuntime(options = {}) {
  const storageRuntime =
    createStorageProvider(options);

  try {
    const database =
      new BalaBaseDatabase(storageRuntime.provider);

    return Object.freeze({
      database,

      provider: storageRuntime.provider,

      registry: storageRuntime.registry,

      descriptor: storageRuntime.descriptor,

      providerId: storageRuntime.providerId,

      providerType:
        storageRuntime.config.providerType,

      close: storageRuntime.close
    });
  } catch (error) {
    try {
      storageRuntime.close();
    } catch {
      // Preserve the original initialization error.
    }

    throw error;
  }
}
  
