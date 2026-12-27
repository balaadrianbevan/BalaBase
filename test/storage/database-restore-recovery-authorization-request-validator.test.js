/*
 * BALABASE AUTHORIZATION REQUEST VALIDATOR TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationRequestValidator
} from "../../src/storage/database-restore-recovery-authorization-request-validator.js";

const validRequest = {
  principalId: "user-1",
  action: "database.restore",
  resourceId: "database-1",
  projectId: "project-1",
  operatorReference: "maintenance-1"
};

test("request validator accepts a valid restore request", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationRequestValidator();

  assert.equal(
    validator.validate(validRequest).valid,
    true
  );
});

test("request validator accepts a notification worker request", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationRequestValidator();

  assert.equal(
    validator.validate({
      ...validRequest,
      action: "notification.worker.execute"
    }).valid,
    true
  );
});

test("request validator rejects missing principal", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationRequestValidator();

  const result = validator.validate({
    ...validRequest,
    principalId: ""
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("principalId-required"));
});

test("request validator rejects unsupported actions", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationRequestValidator();

  const result = validator.validate({
    ...validRequest,
    action: "database.delete"
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("unsupported-action"));
});

test("request validator rejects an oversized resource identifier", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationRequestValidator();

  const result = validator.validate({
    ...validRequest,
    resourceId: "x".repeat(1025)
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("resourceId-too-long"));
});
