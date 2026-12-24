import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  AuthorizationSchemaInitializer
} from "../../../src/storage/restore-authorization-persistence/authorization-schema-initializer.js";

import {
  SQLiteAuthorizationRevocationAdapter
} from "../../../src/storage/restore-authorization-persistence/sqlite-authorization-revocation-adapter.js";

test("persists and retrieves revocation evidence", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  AuthorizationSchemaInitializer.initialize(database);

  try {
    const adapter = new SQLiteAuthorizationRevocationAdapter({
      database
    });

    const record = {
      authorizationId: "auth-2",
      revoked: true,
      operatorReference: "operator-2",
      reason: "security-review",
      revokedAt: 1500
    };

    assert.equal(await adapter.put("auth-2", record), true);

    const saved = await adapter.get("auth-2");

    assert.equal(saved.revoked, true);
    assert.equal(saved.authorizationId, "auth-2");
    assert.equal(saved.revokedAt, 1500);
  } finally {
    database.close();
  }
});
