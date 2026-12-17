
/*
 * BALABASE STORAGE PROVIDER CONFIGURATION
 * Version: 1.0.0
 *
 * Validates storage provider configuration.
 * FOR THE GLORY OF YAHUAH
 */

const DEFAULT_PROVIDER = "sqlite";
const DEFAULT_PROVIDER_ID = "sqlite-primary";
const DEFAULT_DATABASE_PATH =
  "./data/balabase-database.sqlite";

export class StorageProviderConfigError extends Error {
  constructor(message, code = "INVALID_STORAGE_CONFIG") {
    super(message);
    this.name = "StorageProviderConfigError";
    this.code = code;
  }
}

export function normalizeStorageProviderConfig(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new StorageProviderConfigError(
      "Storage configuration must be an object."
    );
  }

  const providerType =
    input.providerType ?? DEFAULT_PROVIDER;

  const providerId =
    input.providerId ?? DEFAULT_PROVIDER_ID;

  const databasePath =
    input.databasePath ?? DEFAULT_DATABASE_PATH;

  if (providerType !== "sqlite") {
    throw new StorageProviderConfigError(
      "The requested storage provider is not currently supported.",
      "UNSUPPORTED_STORAGE_PROVIDER"
    );
  }

  if (
    typeof providerId !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(
      providerId
    )
  ) {
    throw new StorageProviderConfigError(
      "Invalid storage provider ID.",
      "INVALID_PROVIDER_ID"
    );
  }

  if (
    typeof databasePath !== "string" ||
    !databasePath.trim() ||
    databasePath.length > 1024 ||
    databasePath.includes("\0")
  ) {
    throw new StorageProviderConfigError(
      "Invalid database path.",
      "INVALID_DATABASE_PATH"
    );
  }

  return Object.freeze({
    providerType,
    providerId,
    databasePath
  });
}

export function readStorageProviderConfig(
  environment = process.env
) {
  if (
    !environment ||
    typeof environment !== "object"
  ) {
    throw new StorageProviderConfigError(
      "Environment configuration is invalid."
    );
  }

  return normalizeStorageProviderConfig({
    providerType:
      environment.BALABASE_STORAGE_PROVIDER,

    providerId:
      environment.BALABASE_STORAGE_PROVIDER_ID,

    databasePath:
      environment.BALABASE_DATABASE_PATH
  });
}
