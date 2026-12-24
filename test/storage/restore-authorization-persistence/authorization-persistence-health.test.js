import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  AuthorizationSchemaInitializer
} from "../../../src/storage/restore-authorization-persistence/authorization-schema-initializer.js";

import {
  AuthorizationPersistenceHealth
} from "../../../src/storage/restore-authorization-persistence/authorization-persistence-health.js";

test("reports healthy authorization persistence", () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  AuthorizationSchemaInitializer.initialize(database);

  try {
    const health = new AuthorizationPersistenceHealth({
      database
    });

    assert.deepEqual(health.check(), {
      ready: true,
      auditValid: true,
      auditEntries: 0
    });
  } finally {
    database.close();
  }
});

test("reports unavailable persistence when database is closed", () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  AuthorizationSchemaInitializer.initialize(database);
  database.close();

  const health = new AuthorizationPersistenceHealth({
    database
  });

  assert.equal(health.check().ready, false);
});
