import test from "node:test";
import assert from "node:assert/strict";

import { BalaBaseSecurityContext } from "../security/security-context.js";
import {
  PlatformOperatorAuthorization,
  PLATFORM_OPERATIONS
} from "../security/platform-operator-authorization.js";
import { PlatformOperatorRestoreAuthorizationProvider } from "./platform-operator-restore-authorization-provider.js";
import { DatabaseRestoreRecoveryAuthorizationIntegrationFactory } from "./database-restore-recovery-authorization-integration-factory.js";
import { DatabaseRestoreRecoveryPermissionPolicy } from "./database-restore-recovery-permission-policy.js";
import { DatabaseRestoreRecoveryAuthorizationRequestValidator } from "./database-restore-recovery-authorization-request-validator.js";
import { DatabaseRestoreRecoveryAuthorizationAuditRecorder } from "./database-restore-recovery-authorization-audit-recorder.js";

async function contextFor(userId) {
  const authenticator = new BalaBaseSecurityContext({
    async validateSession() {
      return { userId, expiresAt: Date.now() + 60000 };
    }
  });
  return authenticator.authenticateSession("s".repeat(48));
}

function createIntegration() {
  const audit = [];
  const replay = new Map();
  const revoked = new Map();
  const operatorAuthorization = new PlatformOperatorAuthorization({
    operatorIds: ["operator-1"]
  });
  const provider = new PlatformOperatorRestoreAuthorizationProvider({
    authorization: operatorAuthorization
  });
  const integration = DatabaseRestoreRecoveryAuthorizationIntegrationFactory.create({
    provider,
    revocationStorage: {
      async get(id) { return revoked.get(id) ?? null; },
      async put(id, record) { revoked.set(id, record); }
    },
    replayStorage: {
      async putIfAbsent(id, record) {
        if (replay.has(id)) return false;
        replay.set(id, record);
        return true;
      }
    },
    auditRecorder: new DatabaseRestoreRecoveryAuthorizationAuditRecorder({
      auditStore: {
        async append(event) {
          audit.push(event);
          return { sequence: audit.length };
        }
      }
    }),
    permissionPolicy: new DatabaseRestoreRecoveryPermissionPolicy({
      permissions: ["platform.database.restore"]
    }),
    maximumLifetimeMs: 120000
  });
  return { integration, audit, replay, revoked };
}

test("platform operator authorization passes persistent single-use lifecycle and audit", async () => {
  const { integration, audit, replay } = createIntegration();
  const securityContext = await contextFor("operator-1");
  const request = {
    principalId: "operator-1",
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    resourceId: "platform:all-registered-databases",
    projectId: null,
    operatorReference: "incident-2026-002",
    confirmation: "RESTORE_ALL_DATABASES",
    securityContext
  };

  const result = await integration.authorizationLifecycle.authorize(request);
  assert.equal(result.authorized, true);
  assert.equal(result.consumed, true);
  assert.equal(result.projectId, null);
  assert.equal(replay.has(result.authorizationId), true);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].event.eventType, "restore.authorization.consumed");
  assert.equal(audit[0].event.principalId, "operator-1");
  assert.equal(audit[0].event.projectId, null);
});

test("platform restore request validator requires explicit null scope and confirmation", () => {
  const validator = new DatabaseRestoreRecoveryAuthorizationRequestValidator();
  const base = {
    principalId: "operator-1",
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    resourceId: "platform:all-registered-databases",
    projectId: null,
    operatorReference: "incident-2026-002",
    confirmation: "RESTORE_ALL_DATABASES"
  };

  assert.equal(validator.validate(base).valid, true);
  assert.equal(validator.validate({ ...base, projectId: "project-1" }).valid, false);
  assert.equal(validator.validate({ ...base, projectId: undefined }).valid, false);
  assert.equal(validator.validate({ ...base, confirmation: "yes" }).valid, false);
});

test("project owners cannot receive platform restore authorization", async () => {
  const { integration } = createIntegration();
  const securityContext = await contextFor("project-owner-1");
  await assert.rejects(
    integration.authorizationLifecycle.authorize({
      principalId: "project-owner-1",
      action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
      resourceId: "platform:all-registered-databases",
      projectId: null,
      operatorReference: "incident-2026-002",
      confirmation: "RESTORE_ALL_DATABASES",
      securityContext
    }),
    /authorization denied/
  );
});
