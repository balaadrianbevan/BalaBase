
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationAuditStoreAdapter
} from "../../src/storage/database-restore-recovery-authorization-audit-store-adapter.js";

test("maps authorization events to the audit-store contract", async () => {
  let captured;

  const adapter =
    new DatabaseRestoreRecoveryAuthorizationAuditStoreAdapter({
      clock: () => 1000,
      auditStore: {
        append: async (record) => {
          captured = record;
          return record;
        }
      }
    });

  await adapter.record({
    eventType: "consumed",
    authorizationId: "auth-1",
    principalId: "user-1",
    action: "database.restore",
    resourceId: "database-1",
    projectId: "project-1",
    operatorReference: "operator-1",
    authorized: true
  });

  assert.equal(captured.operationId, "auth-1");
  assert.equal(captured.outcome, "authorized");
  assert.equal(captured.details.recordedAt, 1000);
  assert.equal(captured.details.automaticAuthorization, false);
});

test("rejects missing authorization identifiers", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationAuditStoreAdapter({
      auditStore: { append: async () => true }
    });

  await assert.rejects(
    adapter.record({ eventType: "consumed" }),
    /authorizationId/
  );
});

test("rejects missing operator references", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationAuditStoreAdapter({
      auditStore: { append: async () => true }
    });

  await assert.rejects(
    adapter.record({
      eventType: "consumed",
      authorizationId: "auth-1"
    }),
    /operatorReference/
  );
});
