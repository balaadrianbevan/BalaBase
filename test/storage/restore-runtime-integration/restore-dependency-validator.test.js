import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreDependencyValidator
} from "../../../src/storage/restore-runtime-integration/restore-dependency-validator.js";

test("rejects missing restore dependencies", () => {
  assert.throws(
    () => RestoreDependencyValidator.validate({}),
    /Missing restore dependencies/
  );
});

test("accepts valid restore dependencies", () => {
  const dependencies = RestoreDependencyValidator.validate({
    authorizationLifecycle: {
      authorize: async () => ({})
    },
    restoreExecutor: async () => ({}),
    auditRecorder: {
      record: async () => true
    },
    identityResolver: async () => ({})
  });

  assert.equal(
    typeof dependencies.restoreExecutor,
    "function"
  );

  assert.equal(dependencies.maximumBodyBytes, 65536);
  assert.ok(Object.isFrozen(dependencies));
});

test("rejects invalid body limits", () => {
  assert.throws(
    () => RestoreDependencyValidator.validate({
      authorizationLifecycle: {
        authorize: async () => ({})
      },
      restoreExecutor: async () => ({}),
      auditRecorder: {
        record: async () => true
      },
      identityResolver: async () => ({}),
      maximumBodyBytes: -1
    }),
    /Invalid request body limit/
  );
});
