/*
 * BALABASE AUTHORIZATION VERIFIER TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationVerifier
} from "../../src/storage/database-restore-recovery-authorization-verifier.js";

const decision = {
  authorized: true,
  authorizationId: "authorization-1",
  principalId: "user-1",
  action: "database.restore",
  resourceId: "database-1",
  projectId: "project-1",
  operatorReference: "maintenance-1",
  issuedAt: 1000,
  expiresAt: 4000
};

function createVerifier(options = {}) {
  return new DatabaseRestoreRecoveryAuthorizationVerifier({
    permissionPolicy: {
      allows: async () => options.allowed !== false
    },
    decisionValidator: {
      validate: () => ({
        valid: options.decisionValid !== false
      })
    },
    scopeValidator: {
      validate: () => ({
        valid: options.scopeValid !== false
      })
    },
    clock: () => 2000
  });
}

test("verifier approves a valid decision", async () => {
  const verifier = createVerifier();

  assert.equal(
    await verifier.verify(decision, {
      principalId: "user-1",
      action: "database.restore",
      resourceId: "database-1",
      projectId: "project-1"
    }),
    true
  );
});

test("verifier rejects a denied permission policy", async () => {
  const verifier = createVerifier({
    allowed: false
  });

  assert.equal(
    await verifier.verify(decision, {
      action: "database.restore",
      resourceId: "database-1"
    }),
    false
  );
});

test("verifier rejects an invalid decision", async () => {
  const verifier = createVerifier({
    decisionValid: false
  });

  assert.equal(
    await verifier.verify(decision, {
      action: "database.restore",
      resourceId: "database-1"
    }),
    false
  );
});

test("verifier rejects an invalid resource scope", async () => {
  const verifier = createVerifier({
    scopeValid: false
  });

  assert.equal(
    await verifier.verify(decision, {
      action: "database.restore",
      resourceId: "database-1"
    }),
    false
  );
});

test("verifier fails closed when the policy throws", async () => {
  const verifier = new DatabaseRestoreRecoveryAuthorizationVerifier({
    permissionPolicy: {
      allows: async () => {
        throw new Error("policy unavailable");
      }
    },
    decisionValidator: {
      validate: () => ({ valid: true })
    },
    scopeValidator: {
      validate: () => ({ valid: true })
    }
  });

  assert.equal(
    await verifier.verify(decision, {
      action: "database.restore",
      resourceId: "database-1"
    }),
    false
  );
});
