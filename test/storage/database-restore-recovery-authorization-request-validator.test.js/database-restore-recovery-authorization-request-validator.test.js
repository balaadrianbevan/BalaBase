/*
 * BALABASE AUTHORIZATION REQUEST VALIDATOR TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationRequestValidator
} from "../../src/storage/database-restore-recovery-authorization-request-validator.js";

const validator =
  new DatabaseRestoreRecoveryAuthorizationRequestValidator();

const validRequest = {
  principalId: "operator-1",
  action: "database.restore",
  resourceId: "database-1",
  operatorReference: "change-100"
};

test("accepts a complete authorization request", () => {
  const result = validator.validate(validRequest);

  assert.equal(result.valid, true);
  assert.deepEqual(result.reasons, []);
});

test("rejects missing principal identity", () => {
  const result = validator.validate({
    ...validRequest,
    principalId: ""
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("principalId-required"));
});

test("rejects missing action", () => {
  const result = validator.validate({
    ...validRequest,
    action: null
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("action-required"));
});

test("rejects missing resource identity", () => {
  const result = validator.validate({
    ...validRequest,
    resourceId: " "
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("resourceId-required"));
});

test("rejects missing operator reference", () => {
  const result = validator.validate({
    ...validRequest,
    operatorReference: undefined
  });

  assert.equal(result.valid, false);
  assert.ok(
    result.reasons.includes("operatorReference-required")
  );
});

test("rejects malformed optional project identity", () => {
  const result = validator.validate({
    ...validRequest,
    projectId: " "
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("projectId-invalid"));
});
