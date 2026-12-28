/*
 * BALABASE DATABASE STORAGE RUNTIME
 * Version: 1.1.0
 *
 * Connects the database engine to a configured storage provider.
 * Additional provider factories and metadata must be injected by
 * trusted application composition; environment values cannot load
 * arbitrary modules or instantiate unregistered providers.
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
  const storageRuntime = createStorageProvider({
    providerType: options.providerType,
    providerId: options.providerId,
    databasePath: options.databasePath,
    providerFactories: options.providerFactories,
    providerMetadata: options.providerMetadata
  });

  try {
    const database =
      new BalaBaseDatabase(storageRuntime.provider);

    return Object.freeze({
      database,
      provider: storageRuntime.provider,
      registry: storageRuntime.registry,
      descriptor: storageRuntime.descriptor,
      providerId: storageRuntime.providerId,
      providerType: storageRuntime.config.providerType,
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
