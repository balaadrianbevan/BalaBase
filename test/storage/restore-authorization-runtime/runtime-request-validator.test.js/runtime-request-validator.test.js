import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationRuntimeRequestValidator as Validator }
  from "../../../src/storage/restore-authorization-runtime/runtime-request-validator.js";

const validRequest = {
  securityContext: { trusted: true },
  principalId: "user-1",
  projectId: "project-1",
  resourceId: "database-1",
  action: "database.restore",
  operatorReference: "operation-1"
};

test("accepts a complete restore authorization request", () => {
  const result = Validator.validate(validRequest);

  assert.equal(result.projectId, "project-1");
});

test("rejects an unsupported action", () => {
  assert.throws(() => Validator.validate({
    ...validRequest,
    action: "database.delete"
  }), /Unsupported/);
});

test("rejects missing trusted security context", () => {
  assert.throws(() => Validator.validate({
    ...validRequest,
    securityContext: null
  }), /Trusted security context/);
});
