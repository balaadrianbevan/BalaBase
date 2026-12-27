/*
 * BALABASE STAGE 17 AUTHORIZATION FACTORY TESTS
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthorizationIntegrationFactory
} from "../../src/storage/stage-17-authorization-integration-factory.js";

test("factory rejects missing required dependencies", () => {
  assert.throws(
    () => Stage17AuthorizationIntegrationFactory.create({}),
    /authorizationLifecycle is required/
  );
});

test("factory creates all integration components", () => {
  const authorizationLifecycle = {
    authorize: async () => ({
      authorized: true,
      consumed: true
    })
  };

  const restoreService = {
    restoreDatabase: async () => ({
      success: true
    })
  };

  const auditStore = {
    append: async () => true
  };

  const replayStore = {
    checkConnection: async () => true
  };

  const revocationStore = {
    checkConnection: async () => true
  };

  const integration =
    Stage17AuthorizationIntegrationFactory.create({
      authorizationLifecycle,
      restoreService,
      auditStore,
      replayStore,
      revocationStore
    });

  assert.ok(integration.contextValidator);
  assert.ok(integration.requestValidator);
  assert.ok(integration.scopeValidator);
  assert.ok(integration.decisionValidator);
  assert.ok(integration.permissionPolicy);
  assert.ok(integration.auditAdapter);
  assert.ok(integration.executionGate);
  assert.ok(integration.healthCheck);

  assert.equal(Object.isFrozen(integration), true);
});

test("execution gate rejects untrusted context", async () => {
  const integration =
    Stage17AuthorizationIntegrationFactory.create({
      authorizationLifecycle: {
        authorize: async () => ({
          authorized: true,
          consumed: true
        })
      },
      restoreService: {
        restoreDatabase: async () => ({
          success: true
        })
      },
      auditStore: {
        append: async () => true
      },
      replayStore: {
        checkConnection: async () => true
      },
      revocationStore: {
        checkConnection: async () => true
      }
    });

  await assert.rejects(
    integration.executionGate.execute(
      {
        explicitlyRequested: true,
        destinationPath: "/tmp/database.sqlite",
        backupPath: "/tmp/backup.sqlite",
        operatorReference: "operator-1",
        projectId: "project-1"
      },
      {
        trusted: false,
        userId: "user-1",
        projectId: "project-1"
      }
    ),
    /Untrusted/
  );
});

test("execution gate rejects project mismatch", async () => {
  const integration =
    Stage17AuthorizationIntegrationFactory.create({
      authorizationLifecycle: {
        authorize: async () => ({
          authorized: true,
          consumed: true
        })
      },
      restoreService: {
        restoreDatabase: async () => ({
          success: true
        })
      },
      auditStore: {
        append: async () => true
      },
      replayStore: {
        checkConnection: async () => true
      },
      revocationStore: {
        checkConnection: async () => true
      }
    });

  await assert.rejects(
    integration.executionGate.execute(
      {
        explicitlyRequested: true,
        destinationPath: "/tmp/database.sqlite",
        backupPath: "/tmp/backup.sqlite",
        operatorReference: "operator-1",
        projectId: "project-2"
      },
      {
        trusted: true,
        userId: "user-1",
        projectId: "project-1"
      }
    ),
    /project scope mismatch/
  );
});
