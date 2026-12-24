import test from "node:test";
import assert from "node:assert/strict";
import { AuthorizationRequestBinding } from "../../../src/storage/restore-authorization-hardening/authorization-request-binding.js";

const decision = {
  principalId: "user-1",
  projectId: "project-1",
  resourceId: "database-1",
  action: "database.restore",
  operatorReference: "operator-1"
};

test("accepts matching authorization scope", () => {
  assert.equal(
    AuthorizationRequestBinding.assert(decision, { ...decision }),
    true
  );
});

test("rejects a different project", () => {
  assert.throws(() =>
    AuthorizationRequestBinding.assert(decision, {
      ...decision,
      projectId: "project-2"
    })
  );
});

test("rejects a different principal", () => {
  assert.throws(() =>
    AuthorizationRequestBinding.assert(decision, {
      ...decision,
      principalId: "user-2"
    })
  );
});
