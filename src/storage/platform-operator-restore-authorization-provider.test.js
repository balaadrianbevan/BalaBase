import test from "node:test";
import assert from "node:assert/strict";

import {
  BalaBaseSecurityContext
} from "../security/security-context.js";
import {
  PlatformOperatorAuthorization,
  PLATFORM_OPERATIONS
} from "../security/platform-operator-authorization.js";
import {
  PlatformOperatorRestoreAuthorizationProvider
} from "./platform-operator-restore-authorization-provider.js";

async function createContext(userId) {
  const authenticator = new BalaBaseSecurityContext({
    async validateSession() {
      return {
        userId,
        expiresAt: Date.now() + 60000
      };
    }
  });
  return authenticator.authenticateSession("s".repeat(48));
}

function createProvider() {
  const authorization = new PlatformOperatorAuthorization({
    operatorIds: ["operator-1"]
  });
  return new PlatformOperatorRestoreAuthorizationProvider({ authorization });
}

test("adapts a genuine allowlisted operator decision to platform-scoped restore authorization", async () => {
  const provider = createProvider();
  const securityContext = await createContext("operator-1");
  const request = {
    securityContext,
    principalId: "operator-1",
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    resourceId: "platform:all-registered-databases",
    projectId: null,
    confirmation: "RESTORE_ALL_DATABASES",
    operatorReference: "incident-2026-001"
  };

  const decision = await provider.authorize(request);

  assert.equal(decision.authorized, true);
  assert.equal(decision.scope, "platform");
  assert.equal(decision.projectId, null);
  assert.equal(decision.resourceId, request.resourceId);
  assert.equal(await provider.verify(decision, request), true);
});

test("rejects project owners and fabricated security contexts", async () => {
  const provider = createProvider();
  const projectOwnerContext = await createContext("project-owner-1");

  await assert.rejects(
    provider.authorize({
      securityContext: projectOwnerContext,
      principalId: "project-owner-1",
      action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
      resourceId: "platform:all-registered-databases",
      projectId: null,
      confirmation: "RESTORE_ALL_DATABASES",
      operatorReference: "incident-1"
    }),
    /authorization denied/
  );

  await assert.rejects(
    provider.authorize({
      securityContext: Object.freeze({ userId: "operator-1" }),
      principalId: "operator-1",
      action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
      resourceId: "platform:all-registered-databases",
      projectId: null,
      confirmation: "RESTORE_ALL_DATABASES",
      operatorReference: "incident-1"
    }),
    /trusted security context/
  );
});

test("rejects project scope, incorrect confirmation, action and identity substitution", async () => {
  const provider = createProvider();
  const securityContext = await createContext("operator-1");
  const base = {
    securityContext,
    principalId: "operator-1",
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    resourceId: "platform:all-registered-databases",
    projectId: null,
    confirmation: "RESTORE_ALL_DATABASES",
    operatorReference: "incident-1"
  };

  await assert.rejects(
    provider.authorize({ ...base, projectId: "project-1" }),
    /cannot be project-scoped/
  );
  await assert.rejects(
    provider.authorize({ ...base, confirmation: "yes" }),
    /confirmation/
  );
  await assert.rejects(
    provider.authorize({ ...base, action: "database.restore" }),
    /Unsupported platform restore action/
  );
  await assert.rejects(
    provider.authorize({ ...base, principalId: "different-user" }),
    /does not match/
  );
});

test("verification binds action, principal, project scope, resource and operator reference", async () => {
  const provider = createProvider();
  const securityContext = await createContext("operator-1");
  const request = {
    securityContext,
    principalId: "operator-1",
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    resourceId: "platform:all-registered-databases",
    projectId: null,
    confirmation: "RESTORE_ALL_DATABASES",
    operatorReference: "incident-1"
  };
  const decision = await provider.authorize(request);

  assert.equal(await provider.verify(decision, {
    ...request,
    resourceId: "platform:other-resource"
  }), false);
  assert.equal(await provider.verify(decision, {
    ...request,
    principalId: "different-user"
  }), false);
  assert.equal(await provider.verify(decision, {
    ...request,
    projectId: "project-1"
  }), false);
  assert.equal(await provider.verify(decision, {
    ...request,
    operatorReference: "incident-2"
  }), false);
  assert.equal(await provider.verify(decision, {
    ...request,
    confirmation: "yes"
  }), false);
});
