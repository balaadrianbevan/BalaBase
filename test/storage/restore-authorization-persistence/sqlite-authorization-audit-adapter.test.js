import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  AuthorizationSchemaInitializer
} from "../../../src/storage/restore-authorization-persistence/authorization-schema-initializer.js";

import {
  SQLiteAuthorizationAuditAdapter
} from "../../../src/storage/restore-authorization-persistence/sqlite-authorization-audit-adapter.js";

import {
  AuthorizationAuditChainVerifier
} from "../../../src/storage/restore-authorization-persistence/authorization-audit-chain-verifier.js";

test("records audit events with a verifiable hash chain", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  AuthorizationSchemaInitializer.initialize(database);

  try {
    const adapter = new SQLiteAuthorizationAuditAdapter({
      database
    });

    await adapter.append({
      eventType: "authorization-decision",
      authorizationId: "auth-3",
      recordedAt: 1000
    });

    await adapter.append({
      eventType: "authorization-consumed",
      authorizationId: "auth-3",
      recordedAt: 1100
    });

    const entries = await adapter.getAll();
    const result = new AuthorizationAuditChainVerifier().verify(entries);

    assert.equal(entries.length, 2);
    assert.equal(result.valid, true);
    assert.equal(result.count, 2);
  } finally {
    database.close();
  }
});

test("detects modified audit evidence", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  AuthorizationSchemaInitializer.initialize(database);

  try {
    const adapter = new SQLiteAuthorizationAuditAdapter({
      database
    });

    await adapter.append({
      eventType: "authorization-decision",
      recordedAt: 1000
    });

    const entries = await adapter.getAll();
    entries[0].event.eventType = "modified";

    const result = new AuthorizationAuditChainVerifier().verify(entries);

    assert.equal(result.valid, false);
  } finally {
    database.close();
  }
});
