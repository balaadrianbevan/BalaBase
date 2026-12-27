/*
 * BALABASE RESTORE AND NOTIFICATION AUTHORIZATION TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryRestoreAuthorizationEnforcer
} from "../../src/storage/database-restore-recovery-restore-authorization-enforcer.js";

import {
  DatabaseRestoreRecoveryNotificationAuthorizationAdapter
} from "../../src/storage/database-restore-recovery-notification-authorization-adapter.js";

function createProvider() {
  const requests = [];

  return {
    requests,

    async authorize(request) {
      requests.push(request);

      return {
        authorized: true,
        consumed: true,
        authorizationId: "adapter-auth-1"
      };
    }
  };
}

test("restore enforcer requests database.restore authorization", async () => {
  const provider = createProvider();

  const enforcer =
    new DatabaseRestoreRecoveryRestoreAuthorizationEnforcer({
      authorizationProvider: provider
    });

  const result = await enforcer.enforce({
    principalId: "operator-1",
    resourceId: "database-1",
    operatorReference: "change-400"
  });

  assert.equal(result.consumed, true);
  assert.equal(
    provider.requests[0].action,
    "database.restore"
  );
});

test("notification adapter requests worker authorization", async () => {
  const provider = createProvider();

  const adapter =
    new DatabaseRestoreRecoveryNotificationAuthorizationAdapter({
      authorizationProvider: provider
    });

  const result = await adapter.authorize({
    principalId: "operator-2",
    resourceId: "notification-worker-1",
    operatorReference: "change-401"
  });

  assert.equal(result.consumed, true);

  assert.equal(
    provider.requests[0].action,
    "notification.worker.execute"
  );
});

test("restore enforcer rejects unconsumed authorization", async () => {
  const provider = {
    async authorize() {
      return {
        authorized: true,
        consumed: false
      };
    }
  };

  const enforcer =
    new DatabaseRestoreRecoveryRestoreAuthorizationEnforcer({
      authorizationProvider: provider
    });

  await assert.rejects(
    enforcer.enforce({
      principalId: "operator-1",
      resourceId: "database-1",
      operatorReference: "change-402"
    }),
    /denied/
  );
});
