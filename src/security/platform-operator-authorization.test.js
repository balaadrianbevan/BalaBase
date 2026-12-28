import test from "node:test";
import assert from "node:assert/strict";

import {
  BalaBaseSecurityContext
} from "./security-context.js";
import {
  parsePlatformOperatorIds,
  PlatformOperatorAuthorization,
  PLATFORM_OPERATIONS
} from "./platform-operator-authorization.js";

function createContext(userId) {
  const authenticator = new BalaBaseSecurityContext({
    async validateSession(token) {
      return {
        userId,
        expiresAt: Date.now() + 60000
      };
    }
  });
  return authenticator.authenticateSession("s".repeat(48));
}

test("only explicitly allowlisted trusted identities receive platform restore authority", async () => {
  const authorization = new PlatformOperatorAuthorization({
    operatorIds: ["platform-operator-1"]
  });
  const operatorContext = await createContext("platform-operator-1");
  const projectOwnerContext = await createContext("project-owner-1");

  const request = {
    securityContext: operatorContext,
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    confirmation: "RESTORE_ALL_DATABASES",
    operatorReference: "incident-2026-001"
  };

  const decision = authorization.authorize(request);
  assert.equal(authorization.isOperator(operatorContext), true);
  assert.equal(authorization.isOperator(projectOwnerContext), false);
  assert.equal(authorization.isOperator(Object.freeze({})), false);
  assert.equal(decision.scope, "platform");
  assert.equal(decision.principalId, "platform-operator-1");
  assert.equal(authorization.verify(decision, request), true);

  assert.throws(() => authorization.authorize({
    ...request,
    securityContext: projectOwnerContext
  }), /authorization denied/);
});

test("rejects fabricated, missing, expired and unsupported authorization requests", async () => {
  const authorization = new PlatformOperatorAuthorization({
    operatorIds: ["operator-1"]
  });
  const context = await createContext("operator-1");

  assert.throws(() => authorization.authorize({
    securityContext: Object.freeze({ userId: "operator-1" }),
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    confirmation: "RESTORE_ALL_DATABASES",
    operatorReference: "incident-1"
  }), /trusted security context/);

  assert.throws(() => authorization.authorize({
    securityContext: context,
    action: "database.restore",
    confirmation: "RESTORE_ALL_DATABASES",
    operatorReference: "incident-1"
  }), /Unsupported platform operation/);

  assert.throws(() => authorization.authorize({
    securityContext: context,
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    confirmation: "yes",
    operatorReference: "incident-1"
  }), /confirmation/);

  assert.equal(authorization.verify(null, {
    securityContext: context,
    operatorReference: "incident-1"
  }), false);
});

test("expires decisions and binds verification to the same operator and reference", async () => {
  let now = Date.now();
  const authorization = new PlatformOperatorAuthorization({
    operatorIds: ["operator-1"],
    clock: () => now,
    maximumLifetimeMs: 1000
  });
  const context = await createContext("operator-1");
  const request = {
    securityContext: context,
    action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
    confirmation: "RESTORE_ALL_DATABASES",
    operatorReference: "incident-1"
  };

  const decision = authorization.authorize(request);
  assert.equal(authorization.verify(decision, request), true);
  assert.equal(authorization.verify(decision, {
    ...request,
    operatorReference: "incident-2"
  }), false);
  assert.equal(authorization.verify(decision, {
    ...request,
    action: "database.restore"
  }), false);

  now += 1001;
  assert.equal(authorization.verify(decision, request), false);
});

test("requires an explicit, unique operator allowlist", () => {
  assert.throws(() => new PlatformOperatorAuthorization(), /At least one/);
  assert.throws(() => new PlatformOperatorAuthorization({
    operatorIds: ["operator-1", "operator-1"]
  }), /Duplicate/);
  assert.throws(() => parsePlatformOperatorIds("operator-1,,operator-2"), /empty entry/);
  assert.deepEqual(parsePlatformOperatorIds("operator-1, operator-2"), [
    "operator-1",
    "operator-2"
  ]);
});
