/*
 * BALABASE AUTHORIZATION INTEGRATION FACTORY TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationIntegrationFactory
} from "../../../src/storage/database-restore-recovery-authorization-integration-factory.js/database-restore-recovery-authorization-integration-factory.js";

function createIntegration() {
  const revocations = new Map();
  const replays = new Map();
  const auditEvents = [];
  let nextId = 0;

  const clock = () => 2000;

  const provider = {
    authorize: async request => {
      nextId += 1;

      return {
        authorized: true,
        authorizationId: `authorization-${nextId}`,
        principalId: request.principalId,
        action: request.action,
        resourceId: request.resourceId,
        projectId: request.projectId,
        operatorReference: request.operatorReference,
        issuedAt: 1000,
        expiresAt: 5000
      };
    },

    verify: async () => true
  };

  const revocationStorage = {
    get: async id => revocations.get(id) ?? null,
    put: async (id, record) => {
      revocations.set(id, record);
    }
  };

  const replayStorage = {
    putIfAbsent: async (id, record) => {
      if (replays.has(id)) {
        return false;
      }

      replays.set(id, record);
      return true;
    }
  };

  const auditRecorder = {
    record: async event => {
      auditEvents.push(event);
    }
  };

  const permissionPolicy = {
    allows: async () => true
  };

  const integration =
    DatabaseRestoreRecoveryAuthorizationIntegrationFactory.create({
      provider,
      revocationStorage,
      replayStorage,
      auditRecorder,
      permissionPolicy,
      clock,
      maximumLifetimeMs: 5000
    });

  return {
    integration,
    revocations,
    replays,
    auditEvents
  };
}

test("factory creates all authorization components", () => {
  const { integration } = createIntegration();

  assert.ok(integration.providerAdapter);
  assert.ok(integration.decisionValidator);
  assert.ok(integration.scopeValidator);
  assert.ok(integration.authorizationVerifier);
  assert.ok(integration.revocationStore);
  assert.ok(integration.replayStore);
  assert.ok(integration.requestValidator);
  assert.ok(integration.authorizationLifecycle);
  assert.ok(integration.restoreAuthorizationEnforcer);
  assert.ok(integration.notificationAuthorizationAdapter);
});

test("restore enforcer consumes authorization through lifecycle", async () => {
  const { integration } = createIntegration();

  const result =
    await integration.restoreAuthorizationEnforcer.enforce({
      principalId: "user-1",
      resourceId: "database-1",
      projectId: "project-1",
      operatorReference: "maintenance-1"
    });

  assert.equal(result.authorized, true);
  assert.equal(result.consumed, true);
});

test("notification adapter consumes worker authorization", async () => {
  const { integration } = createIntegration();

  const result =
    await integration.notificationAuthorizationAdapter.authorize({
      principalId: "worker-1",
      resourceId: "notification-queue-1",
      projectId: "project-1",
      operatorReference: "worker-maintenance"
    });

  assert.equal(result.authorized, true);
  assert.equal(result.consumed, true);
  assert.equal(result.action, "notification.worker.execute");
});

test("factory rejects missing persistent replay storage", () => {
  assert.throws(
    () => DatabaseRestoreRecoveryAuthorizationIntegrationFactory.create({
      provider: {
        authorize() {},
        verify() {}
      },
      revocationStorage: {
        get() {},
        put() {}
      },
      replayStorage: {},
      auditRecorder: {
        record() {}
      },
      permissionPolicy: {
        allows() {}
      }
    }),
    /Atomic persistent replay storage/
  );
});
