/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION ENFORCER TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationEnforcer
} from "../../src/storage/database-restore-recovery-authorization-enforcer.js";

import {
  DatabaseRestoreRecoveryRequestValidator
} from "../../src/storage/database-restore-recovery-request-validator.js";

import {
  DatabaseRestoreRecoveryDecisionValidator
} from "../../src/storage/database-restore-recovery-decision-validator.js";

import {
  DatabaseRestoreRecoveryResourceScopeValidator
} from "../../src/storage/database-restore-recovery-resource-scope-validator.js";

function createEnforcer(options = {}) {
  const now = 10000;

  const decision = {
    authorized: true,
    authorizationId: "authorization-test-1",
    principalId: "user-test-1",
    projectId: "project-test-1",
    resourceId: "database-test-1",
    action: "database.restore",
    issuedAt: 9000,
    expiresAt: 15000
  };

  const auditEvents = [];

  const enforcer =
    new DatabaseRestoreRecoveryAuthorizationEnforcer({
      provider: {
        authorize: async () => decision,
        verify: async () => true
      },

      revocationStorage: {
        get: async () => options.revoked ? { revoked: true } : null
      },

      replayStorage: {
        putIfAbsent: async () => options.replayAccepted !== false
      },

      auditRecorder: {
        record: event => auditEvents.push(event)
      },

      permissionPolicy: {
        allows: async () => options.policyAllowed !== false
      },

      requestValidator:
        new DatabaseRestoreRecoveryRequestValidator(),

      decisionValidator:
        new DatabaseRestoreRecoveryDecisionValidator({
          clock: () => now,
          maximumLifetimeMs: 10000
        }),

      resourceScopeValidator:
        new DatabaseRestoreRecoveryResourceScopeValidator(),

      clock: () => now
    });

  return { enforcer, auditEvents };
}

const validRequest = {
  principalId: "user-test-1",
  projectId: "project-test-1",
  resourceId: "database-test-1",
  operatorReference: "approved-maintenance",
  action: "database.restore"
};

test("enforcer accepts a valid authorization", async () => {
  const { enforcer, auditEvents } = createEnforcer();

  const result = await enforcer.enforce(validRequest);

  assert.equal(result.authorized, true);
  assert.equal(
    result.authorizationId,
    "authorization-test-1"
  );

  assert.equal(
    auditEvents.some(
      event => event.eventType === "restore.authorization.accepted"
    ),
    true
  );
});

test("enforcer rejects a denied permission policy", async () => {
  const { enforcer } = createEnforcer({
    policyAllowed: false
  });

  await assert.rejects(
    () => enforcer.enforce(validRequest),
    /Permission policy denied/
  );
});

test("enforcer rejects revoked authorization", async () => {
  const { enforcer } = createEnforcer({
    revoked: true
  });

  await assert.rejects(
    () => enforcer.enforce(validRequest),
    /revoked/
  );
});

test("enforcer rejects a replayed authorization", async () => {
  const { enforcer } = createEnforcer({
    replayAccepted: false
  });

  await assert.rejects(
    () => enforcer.enforce(validRequest),
    /replay/
  );
});

test("enforcer rejects an invalid request", async () => {
  const { enforcer } = createEnforcer();

  await assert.rejects(
    () => enforcer.enforce({
      projectId: "project-test-1",
      resourceId: "database-test-1",
      operatorReference: "approved-maintenance"
    }),
    /principalId/
  );
});
