/*
 * BALABASE STORAGE PROVIDER CONFIGURATION TESTS
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeStorageProviderConfig,
  readStorageProviderConfig,
  StorageProviderConfigError
} from "./storage-provider-config.js";

test("1. supplies safe default SQLite configuration", () => {
  const config = normalizeStorageProviderConfig();

  assert.equal(config.providerType, "sqlite");
  assert.equal(config.providerId, "sqlite-primary");
  assert.equal(config.databasePath, "./data/balabase-database.sqlite");
});

test("2. accepts explicit SQLite configuration", () => {
  const config = normalizeStorageProviderConfig({
    providerType: "sqlite",
    providerId: "primary",
    databasePath: "./data/custom.sqlite"
  });

  assert.equal(config.providerId, "primary");
  assert.equal(config.databasePath, "./data/custom.sqlite");
});

test("3. accepts a provider-neutral external type without a SQLite path", () => {
  const config = normalizeStorageProviderConfig({
    providerType: "postgres",
    providerId: "remote-primary"
  });

  assert.equal(config.providerType, "postgres");
  assert.equal(config.providerId, "remote-primary");
  assert.equal(config.databasePath, null);
});

test("4. rejects malformed provider types", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      providerType: "Postgres"
    }),
    error => error.code === "INVALID_PROVIDER_TYPE"
  );
});

test("5. rejects invalid provider IDs", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      providerId: "../invalid"
    }),
    error => error.code === "INVALID_PROVIDER_ID"
  );
});

test("6. rejects empty database paths when supplied", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      providerType: "postgres",
      databasePath: " "
    }),
    error => error.code === "INVALID_DATABASE_PATH"
  );
});

test("7. rejects excessively long database paths", () => {
  assert.throws(
    () => normalizeStorageProviderConfig({
      databasePath: "a".repeat(1025)
    }),
    error => error.code === "INVALID_DATABASE_PATH"
  );
});

test("8. rejects non-object configuration", () => {
  assert.throws(
    () => normalizeStorageProviderConfig(null),
    StorageProviderConfigError
  );
});

test("9. reads provider-neutral configuration from environment variables", () => {
  const config = readStorageProviderConfig({
    BALABASE_STORAGE_PROVIDER: "postgres",
    BALABASE_STORAGE_PROVIDER_ID: "environment-primary"
  });

  assert.equal(config.providerType, "postgres");
  assert.equal(config.providerId, "environment-primary");
  assert.equal(config.databasePath, null);
});

test("10. returns immutable configuration", () => {
  const config = normalizeStorageProviderConfig();

  assert.equal(Object.isFrozen(config), true);
});

test("11. rejects invalid environment input", () => {
  assert.throws(
    () => readStorageProviderConfig(null),
    StorageProviderConfigError
  );
});
