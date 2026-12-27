import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationRuntimeConfigValidator as Config }
  from "../../../src/storage/restore-authorization-runtime/runtime-config-validator.js";
import { RestoreAuthorizationDependencyValidator as Dependencies }
  from "../../../src/storage/restore-authorization-runtime/runtime-dependency-validator.js";

test("runtime configuration rejects incomplete authorization provider", () => {
  assert.throws(() => Config.validate({
    database: { prepare() {}, exec() {} },
    permissionPolicy: { allows() {} }
  }), /Trusted project authorization/);
});

test("runtime dependencies require lifecycle", () => {
  assert.throws(() => Dependencies.validate({
    persistence: {
      revocationStorage: {},
      replayStorage: {},
      auditStorage: {}
    },
    authorization: {},
    projectAuthorization: { authorize() {} },
    permissionPolicy: { allows() {} }
  }), /lifecycle is unavailable/);
});
