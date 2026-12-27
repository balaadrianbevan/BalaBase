import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreApiIntegrationValidator
} from "../../src/storage/stage-17-restore-api-integration-validator.js";

test("accepts complete API integration", () => {
  const validator = new Stage17RestoreApiIntegrationValidator();

  const result = validator.validate({
    registrar: { register() {} },
    controller: { handle() {} },
    authenticationMiddleware() {},
    permissionMiddleware() {},
    readinessMiddleware() {}
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.failed, []);
});

test("rejects missing authentication middleware", () => {
  const validator = new Stage17RestoreApiIntegrationValidator();

  const result = validator.validate({
    registrar: { register() {} },
    controller: { handle() {} },
    permissionMiddleware() {},
    readinessMiddleware() {}
  });

  assert.equal(result.valid, false);
  assert.ok(result.failed.includes("authenticationMiddleware"));
});

test("assertValid throws for incomplete integration", () => {
  const validator = new Stage17RestoreApiIntegrationValidator();

  assert.throws(() =>
    validator.assertValid({})
  );
});
