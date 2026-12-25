import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationRuntimeConfigValidator as Validator }
  from "../../../src/storage/restore-authorization-runtime/runtime-config-validator.js";

test("accepts valid runtime configuration", () => {
  const database = {
    prepare() {},
    exec() {}
  };

  const result = Validator.validate({
    database,
    projectAuthorization: { authorize() {} },
    permissionPolicy: { allows() {} }
  });

  assert.equal(result.database, database);
  assert.equal(result.maximumLifetimeMs, 300000);
});

test("rejects missing database", () => {
  assert.throws(() => Validator.validate({}), /SQLite database/);
});

test("rejects non-persistent production configuration", () => {
  assert.throws(() => Validator.validate({
    database: { prepare() {}, exec() {} },
    projectAuthorization: { authorize() {} },
    permissionPolicy: { allows() {} },
    isProduction: true,
    isPersistent: false
  }), /must be persistent/);
});

test("rejects invalid clock", () => {
  assert.throws(() => Validator.validate({
    database: { prepare() {}, exec() {} },
    projectAuthorization: { authorize() {} },
    permissionPolicy: { allows() {} },
    clock: 10
  }), /clock must be a function/);
});
