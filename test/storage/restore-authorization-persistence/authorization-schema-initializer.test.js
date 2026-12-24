import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  AuthorizationSchemaInitializer
} from "../../../src/storage/restore-authorization-persistence/authorization-schema-initializer.js";

test("creates authorization persistence tables", () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");

  try {
    const result = AuthorizationSchemaInitializer.initialize(database);

    assert.equal(result.initialized, true);

    const tables = database.prepare(`
      SELECT name FROM sqlite_master WHERE type = 'table'
    `).all().map(row => row.name);

    assert.ok(tables.includes(
      "balabase_restore_authorization_revocations"
    ));
    assert.ok(tables.includes(
      "balabase_restore_authorization_replays"
    ));
    assert.ok(tables.includes(
      "balabase_restore_authorization_audit"
    ));
  } finally {
    database.close();
  }
});

test("rejects a schema version newer than the runtime", () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");

  try {
    database.exec(`
      CREATE TABLE balabase_authorization_schema_version (
        id INTEGER PRIMARY KEY,
        version INTEGER NOT NULL
      )
    `);

    database.prepare(`
      INSERT INTO balabase_authorization_schema_version
      (id, version) VALUES (1, 999)
    `).run();

    assert.throws(() =>
      AuthorizationSchemaInitializer.initialize(database)
    );
  } finally {
    database.close();
  }
});
