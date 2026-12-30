/*
 * BALABASE AUTHORIZATION PROVIDER ADAPTER TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationProviderAdapter
} from "../../src/storage/database-restore-recovery-authorization-provider-adapter.js";

const request = {
  principalId: "user-1",
  action: "database.restore",
  resourceId: "database-1",
  operatorReference: "maintenance-1"
};

function createDecision() {
  return {
    authorized: true,
    authorizationId: "authorization-1",
    principalId: request.principalId,
    action: request.action,
    resourceId: request.resourceId,
    operatorReference: request.operatorReference,
    issuedAt: 1000,
    expiresAt: 5000
  };
}

test("adapter accepts a verified authorization decision", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
      provider: {
        authorize: async () => createDecision(),
        verify: async () => true
      }
    });

  const result = await adapter.authorize(request);

  assert.equal(result.authorized, true);
  assert.equal(result.authorizationId, "authorization-1");
  assert.notEqual(result, createDecision());
});

test("adapter rejects an unverified decision", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
      provider: {
        authorize: async () => createDecision(),
        verify: async () => false
      }
    });

  await assert.rejects(
    () => adapter.authorize(request),
    /verification failed/
  );
});

test("adapter rejects a denied decision", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
      provider: {
        authorize: async () => ({
          ...createDecision(),
          authorized: false
        }),
        verify: async () => true
      }
    });

  await assert.rejects(
    () => adapter.authorize(request),
    /denied/
  );
});

test("adapter rejects missing provider methods", () => {
  assert.throws(
    () => new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
      provider: {
        authorize() {}
      }
    }),
    /trusted authorization provider/i
  );
});
