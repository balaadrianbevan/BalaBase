
/*
 * BALABASE STORAGE PROVIDER CONFIGURATION TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeStorageProviderConfig,
  readStorageProviderConfig,
  StorageProviderConfigError
} from "./storage-provider-config.js";

test("1. supplies safe default configuration", () => {
  const config = normalizeStorageProviderConfig();

  assert.equal(config.providerType, "sqlite");
  assert.equal(config.providerId, "sqlite-primary");
  assert.equal(
    config.databasePath,
    "./data/balabase-database.sqlite"
  );
});

test("2. accepts explicit SQLite configuration", () => {
  const config = normalizeStorageProviderConfig({
    providerType: "sqlite",
    providerId: "primary",
    databasePath: "./data/custom.sqlite"
  });

  assert.equal(config.providerId, "primary");
  assert.equal(
    config.databasePath,
    "./data/custom.sqlite"
  );
});

test("3. rejects unsupported providers", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      providerType: "unknown"
    }),
    error =>
      error.code === "UNSUPPORTED_STORAGE_PROVIDER"
  );
});

test("4. rejects invalid provider IDs", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      providerId: "../invalid"
    }),
    error => error.code === "INVALID_PROVIDER_ID"
  );
});

test("5. rejects empty database paths", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      databasePath: " "
    }),
    error => error.code === "INVALID_DATABASE_PATH"
  );
});

test("6. rejects excessively long database paths", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      databasePath: "a".repeat(1025)
    }),
    error => error.code === "INVALID_DATABASE_PATH"
  );
});

test("7. rejects non-object configuration", () => {
  assert.throws(
    () => normalizeStorageProviderConfig(null),
    StorageProviderConfigError
  );
});

test("8. reads configuration from environment variables", () => {
  const config = readStorageProviderConfig({
    BALABASE_STORAGE_PROVIDER: "sqlite",
    BALABASE_STORAGE_PROVIDER_ID: "environment-primary",
    BALABASE_DATABASE_PATH: ":memory:"
  });

  assert.equal(config.providerType, "sqlite");
  assert.equal(
    config.providerId,
    "environment-primary"
  );
  assert.equal(config.databasePath, ":memory:");
});

test("9. returns immutable configuration", () => {
  const config = normalizeStorageProviderConfig();

  assert.equal(Object.isFrozen(config), true);
});

test("10. rejects invalid environment input", () => {
  assert.throws(
    () => readStorageProviderConfig(null),
    StorageProviderConfigError
  );
});
