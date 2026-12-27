import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationDependencyValidator as Validator }
  from "../../../src/storage/restore-authorization-runtime/runtime-dependency-validator.js";

test("accepts complete dependencies", () => {
  assert.equal(Validator.validate({
    persistence: {
      revocationStorage: {},
      replayStorage: {},
      auditStorage: {}
    },
    authorization: {
      authorizationLifecycle: {}
    },
    projectAuthorization: { authorize() {} },
    permissionPolicy: { allows() {} }
  }), true);
});

test("rejects missing persistent replay storage", () => {
  assert.throws(() => Validator.validate({
    persistence: {
      revocationStorage: {},
      auditStorage: {}
    },
    authorization: { authorizationLifecycle: {} },
    projectAuthorization: { authorize() {} },
    permissionPolicy: { allows() {} }
  }), /incomplete/);
});
