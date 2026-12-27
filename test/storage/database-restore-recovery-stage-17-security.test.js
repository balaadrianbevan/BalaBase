
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryPermissionPolicy
} from "../../src/storage/database-restore-recovery-permission-policy.js";

import {
  DatabaseRestoreRecoveryAuthorizationDecisionValidator
} from "../../src/storage/database-restore-recovery-authorization-decision-validator.js";

import {
  DatabaseRestoreRecoveryResourceScopeValidator
} from "../../src/storage/database-restore-recovery-resource-scope-validator.js";

import {
  DatabaseRestoreRecoveryAuthorizationVerifier
} from "../../src/storage/database-restore-recovery-authorization-verifier.js";

const now = 100000;

function createDecision(overrides = {}) {
  return {
    authorizationId: "auth-1",
    principalId: "operator-1",
    action: "database.recovery.execute",
    resourceId: "database-1",
    operatorReference: "change-1",
    authorized: true,
    issuedAt: now - 1000,
    expiresAt: now + 10000,
    ...overrides
  };
}

function createVerifier() {
  return new DatabaseRestoreRecoveryAuthorizationVerifier({
    permissionPolicy: new DatabaseRestoreRecoveryPermissionPolicy(),
    decisionValidator:
      new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
        clock: () => now
      }),
    scopeValidator:
      new DatabaseRestoreRecoveryResourceScopeValidator()
  });
}

test("accepts matching valid authorization", async () => {
  const result = await createVerifier().verify(createDecision(), {
    principalId: "operator-1",
    action: "database.recovery.execute",
    resourceId: "database-1"
  });

  assert.equal(result, true);
});

test("rejects unapproved decisions", async () => {
  const result = await createVerifier().verify(
    createDecision({ authorized: false }),
    {
      principalId: "operator-1",
      action: "database.recovery.execute",
      resourceId: "database-1"
    }
  );

  assert.equal(result, false);
});

test("rejects expired authorization", async () => {
  const result = await createVerifier().verify(
    createDecision({ expiresAt: now - 1 }),
    {
      principalId: "operator-1",
      action: "database.recovery.execute",
      resourceId: "database-1"
    }
  );

  assert.equal(result, false);
});

test("rejects a different principal", async () => {
  const result = await createVerifier().verify(createDecision(), {
    principalId: "operator-2",
    action: "database.recovery.execute",
    resourceId: "database-1"
  });

  assert.equal(result, false);
});

test("rejects a different resource", async () => {
  const result = await createVerifier().verify(createDecision(), {
    principalId: "operator-1",
    action: "database.recovery.execute",
    resourceId: "database-2"
  });

  assert.equal(result, false);
});

test("rejects an action absent from the permission policy", async () => {
  const result = await createVerifier().verify(
    createDecision({ action: "database.unknown" }),
    {
      principalId: "operator-1",
      action: "database.unknown",
      resourceId: "database-1"
    }
  );

  assert.equal(result, false);
});

test("rejects missing authorization evidence", async () => {
  const result = await createVerifier().verify(null, {
    principalId: "operator-1",
    action: "database.recovery.execute",
    resourceId: "database-1"
  });

  assert.equal(result, false);
});
