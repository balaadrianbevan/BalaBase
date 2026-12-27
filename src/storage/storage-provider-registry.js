/*
 * BALABASE STORAGE PROVIDER REGISTRY
 * Version: 1.0.0
 *
 * Manages registered storage providers.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  validateStorageProvider
} from "./storage-provider-contract.js";

export class StorageProviderRegistryError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "StorageProviderRegistryError";
    this.code = code;
  }
}

export class StorageProviderRegistry {
  constructor() {
    this.providers = new Map();
  }

  validateProviderId(providerId) {
    if (
      typeof providerId !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(
        providerId
      )
    ) {
      throw new StorageProviderRegistryError(
        "Invalid storage provider ID.",
        "INVALID_PROVIDER_ID"
      );
    }

    return providerId;
  }

  register(providerId, provider, metadata = {}) {
    this.validateProviderId(providerId);

    if (this.providers.has(providerId)) {
      throw new StorageProviderRegistryError(
        "Storage provider is already registered.",
        "PROVIDER_ALREADY_REGISTERED"
      );
    }

    const descriptor =
      validateStorageProvider(
        provider,
        metadata
      );

    const entry = Object.freeze({
      id: providerId,
      provider,
      descriptor
    });

    this.providers.set(providerId, entry);

    return descriptor;
  }

  has(providerId) {
    this.validateProviderId(providerId);
    return this.providers.has(providerId);
  }

  get(providerId) {
    this.validateProviderId(providerId);

    const entry = this.providers.get(providerId);

    return entry?.provider ?? null;
  }

  getDescriptor(providerId) {
    this.validateProviderId(providerId);

    const entry = this.providers.get(providerId);

    return entry?.descriptor ?? null;
  }

  list() {
    return Array.from(
      this.providers.values(),
      entry => Object.freeze({
        id: entry.id,
        name: entry.descriptor.name,
        version: entry.descriptor.version,
        capabilities: entry.descriptor.capabilities
      })
    );
  }

  unregister(providerId) {
    this.validateProviderId(providerId);

    return this.providers.delete(providerId);
  }

  get size() {
    return this.providers.size;
  }
}
