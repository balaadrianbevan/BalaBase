import test from "node:test";
import assert from "node:assert/strict";
import { AuthorizationDecisionContract } from "../../../src/storage/restore-authorization-hardening/authorization-decision-contract.js";

const valid = {
  authorizationId: "auth-1",
  principalId: "user-1",
  action: "database.restore",
  resourceId: "database-1",
  projectId: "project-1",
  operatorReference: "operator-1",
  authorized: true,
  issuedAt: 1000,
  expiresAt: 2000
};

test("accepts a valid restore authorization decision", () => {
  assert.equal(AuthorizationDecisionContract.validate(valid), true);
});

test("rejects an unauthorized decision", () => {
  assert.throws(() =>
    AuthorizationDecisionContract.validate({
      ...valid,
      authorized: false
    })
  );
});

test("rejects an invalid expiry", () => {
  assert.throws(() =>
    AuthorizationDecisionContract.validate({
      ...valid,
      expiresAt: 500
    })
  );
});
