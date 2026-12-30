
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationProviderAdapter
} from "../../src/storage/database-restore-recovery-authorization-provider-adapter.js";

import {
  DatabaseRestoreRecoveryRestoreAuthorizationEnforcer
} from "../../src/storage/database-restore-recovery-restore-authorization-enforcer.js";

import {
  DatabaseRestoreRecoveryExecutionGate
} from "../../src/storage/database-restore-recovery-execution-gate.js";

function createProvider(authorized = true) {
  return {
    async authorize(request) {
      return {
        authorizationId: "auth-100",
        principalId: request.principalId,
        action: request.action,
        resourceId: request.resourceId,
        operatorReference: request.operatorReference,
        authorized,
        issuedAt: Date.now(),
        expiresAt: Date.now() + 60000
      };
    },

    async verify(decision, request) {
      return (
        decision.authorized === authorized &&
        decision.principalId === request.principalId &&
        decision.action === request.action &&
        decision.resourceId === request.resourceId
      );
    }
  };
}

test("trusted provider issues verified authorization", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
      provider: createProvider()
    });

  const decision = await adapter.authorize({
    principalId: "operator-1",
    action: "database.restore",
    resourceId: "database-1",
    operatorReference: "change-1"
  });

  assert.equal(decision.authorized, true);
});

test("rejects authorization denied by provider", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
      provider: createProvider(false)
    });

  await assert.rejects(
    adapter.authorize({
      principalId: "operator-1",
      action: "database.restore",
      resourceId: "database-1",
      operatorReference: "change-1"
    }),
    /Authorization denied/
  );
});

test("rejects failed provider verification", async () => {
  const adapter =
    new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
      provider: {
        async authorize() {
          return { authorized: true };
        },
        async verify() {
          return false;
        }
      }
    });

  await assert.rejects(
    adapter.authorize({
      principalId: "operator-1",
      action: "database.restore",
      resourceId: "database-1"
    }),
    /verification failed/
  );
});

test("restore enforcer requires trusted authorization", async () => {
  const enforcer =
    new DatabaseRestoreRecoveryRestoreAuthorizationEnforcer({
      authorizationProvider: {
        async authorize() {
          return {
            authorized: true,
            consumed: true,
            authorizationId: "auth-100"
          };
        }
      }
    });

  const result = await enforcer.enforce({
    principalId: "operator-1",
    resourceId: "database-1",
    operatorReference: "change-1"
  });

  assert.equal(result.authorized, true);
});

test("execution gate denies missing authorization", () => {
  const gate = new DatabaseRestoreRecoveryExecutionGate({
    authorizationVerifier: {
      verify() {
        return {
          authorized: false,
          reasons: ["missing"]
        };
      }
    }
  });

  const result = gate.assess({
    explicitlyRequested: true,
    integrity: { valid: true },
    ownership: { owned: true }
  });

  assert.equal(result.permittedToConsider, false);
});

test("execution gate denies missing ownership", () => {
  const gate = new DatabaseRestoreRecoveryExecutionGate({
    authorizationVerifier: {
      verify() {
        return { authorized: true };
      }
    }
  });

  const result = gate.assess({
    explicitlyRequested: true,
    authorizationDecision: {},
    expectedAuthorization: {},
    integrity: { valid: true },
    ownership: { owned: false }
  });

  assert.equal(result.permittedToConsider, false);
});