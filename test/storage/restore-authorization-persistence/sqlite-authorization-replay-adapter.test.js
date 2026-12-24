import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  AuthorizationSchemaInitializer
} from "../../../src/storage/restore-authorization-persistence/authorization-schema-initializer.js";

import {
  SQLiteAuthorizationReplayAdapter
} from "../../../src/storage/restore-authorization-persistence/sqlite-authorization-replay-adapter.js";

test("atomically accepts only the first replay claim", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  AuthorizationSchemaInitializer.initialize(database);

  try {
    const adapter = new SQLiteAuthorizationReplayAdapter({ database });

    const record = {
      authorizationId: "auth-1",
      claimedAt: 1000,
      expiresAt: 2000,
      principalId: "user-1",
      action: "database.restore",
      resourceId: "db-1",
      projectId: "project-1",
      operatorReference: "operator-1"
    };

    assert.equal(
      await adapter.putIfAbsent("auth-1", record),
      true
    );

    assert.equal(
      await adapter.putIfAbsent("auth-1", record),
      false
    );

    assert.equal(
      (await adapter.get("auth-1")).principalId,
      "user-1"
    );
  } finally {
    database.close();
  }
});
