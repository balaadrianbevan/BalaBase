/*
 * BALABASE STORAGE PROVIDER CONFIGURATION
 * Version: 1.1.0
 *
 * Validates provider-neutral database storage configuration.
 * Provider implementations are supplied by trusted application
 * composition; configuration never loads modules or code by name.
 *
 * FOR THE GLORY OF YAHUAH
 */

const DEFAULT_PROVIDER = "sqlite";
const DEFAULT_PROVIDER_ID = "sqlite-primary";
const DEFAULT_DATABASE_PATH =
  "./data/balabase-database.sqlite";

const PROVIDER_TYPE_PATTERN =
  /^[a-z][a-z0-9_-]{0,31}$/;

export class StorageProviderConfigError extends Error {
  constructor(message, code = "INVALID_STORAGE_CONFIG") {
    super(message);
    this.name = "StorageProviderConfigError";
    this.code = code;
  }
}

function validateDatabasePath(databasePath) {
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

  return databasePath.trim();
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

  if (
    typeof providerType !== "string" ||
    !PROVIDER_TYPE_PATTERN.test(providerType)
  ) {
    throw new StorageProviderConfigError(
      "Invalid storage provider type.",
      "INVALID_PROVIDER_TYPE"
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

  let databasePath = null;

  if (providerType === "sqlite") {
    databasePath = validateDatabasePath(
      input.databasePath ?? DEFAULT_DATABASE_PATH
    );
  } else if (input.databasePath !== undefined) {
    databasePath = validateDatabasePath(input.databasePath);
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
