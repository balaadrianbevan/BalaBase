/*
 * BALABASE AUTHORIZATION DECISION VALIDATOR TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationDecisionValidator
} from "../../src/storage/database-restore-recovery-authorization-decision-validator.js";

const validDecision = {
  authorized: true,
  authorizationId: "authorization-1",
  principalId: "user-1",
  action: "database.restore",
  resourceId: "database-1",
  operatorReference: "maintenance-1",
  projectId: "project-1",
  issuedAt: 1000,
  expiresAt: 4000
};

test("validator accepts a valid decision", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
      clock: () => 2000,
      maximumLifetimeMs: 5000
    });

  const result = validator.validate(validDecision);

  assert.equal(result.valid, true);
  assert.deepEqual(result.reasons, []);
});

test("validator rejects an expired decision", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
      clock: () => 5000,
      maximumLifetimeMs: 5000
    });

  const result = validator.validate(validDecision);

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("authorization-expired"));
});

test("validator rejects a future-issued decision", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
      clock: () => 500,
      maximumLifetimeMs: 5000
    });

  const result = validator.validate(validDecision);

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("issued-in-future"));
});

test("validator rejects a principal mismatch", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
      clock: () => 2000
    });

  const result = validator.validate(validDecision, {
    principalId: "different-user"
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("principalId-mismatch"));
});

test("validator rejects a decision with excessive lifetime", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
      clock: () => 2000,
      maximumLifetimeMs: 1000
    });

  const result = validator.validate(validDecision);

  assert.equal(result.valid, false);
  assert.ok(
    result.reasons.includes("authorization-lifetime-too-long")
  );
});
