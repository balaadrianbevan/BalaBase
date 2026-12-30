/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION VALIDATOR TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryRequestValidator
} from "../../src/storage/database-restore-recovery-request-validator.js";

import {
  DatabaseRestoreRecoveryDecisionValidator
} from "../../src/storage/database-restore-recovery-decision-validator.js";

import {
  DatabaseRestoreRecoveryResourceScopeValidator
} from "../../src/storage/database-restore-recovery-resource-scope-validator.js";

test("request validator accepts a valid restore request", () => {
  const validator = new DatabaseRestoreRecoveryRequestValidator();

  assert.equal(
    validator.validate({
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "database-1",
      operatorReference: "approved-maintenance",
      action: "database.restore"
    }),
    true
  );
});

test("request validator rejects a missing principal", () => {
  const validator = new DatabaseRestoreRecoveryRequestValidator();

  assert.throws(
    () => validator.validate({
      projectId: "project-1",
      resourceId: "database-1",
      operatorReference: "maintenance"
    }),
    /principalId/
  );
});

test("request validator rejects unsupported actions", () => {
  const validator = new DatabaseRestoreRecoveryRequestValidator();

  assert.throws(
    () => validator.validate({
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "database-1",
      operatorReference: "maintenance",
      action: "database.delete"
    }),
    /Unsupported/
  );
});

test("decision validator accepts an unexpired decision", () => {
  const now = 10000;

  const validator = new DatabaseRestoreRecoveryDecisionValidator({
    clock: () => now,
    maximumLifetimeMs: 5000
  });

  assert.equal(
    validator.validate({
      authorized: true,
      authorizationId: "authorization-1",
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "database-1",
      action: "database.restore",
      issuedAt: 9000,
      expiresAt: 12000
    }),
    true
  );
});

test("decision validator rejects an expired decision", () => {
  const validator = new DatabaseRestoreRecoveryDecisionValidator({
    clock: () => 20000,
    maximumLifetimeMs: 5000
  });

  assert.throws(
    () => validator.validate({
      authorized: true,
      authorizationId: "authorization-1",
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "database-1",
      action: "database.restore",
      issuedAt: 10000,
      expiresAt: 15000
    }),
    /invalid lifetime/
  );
});

test("resource validator rejects mismatched resources", () => {
  const validator =
    new DatabaseRestoreRecoveryResourceScopeValidator();

  const result = validator.validate(
    {
      authorized: true,
      resourceId: "database-b",
      projectId: "project-1"
    },
    {
      resourceId: "database-a",
      projectId: "project-1"
    }
  );

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("resource-scope-mismatch"));
});