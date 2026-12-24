import test from "node:test";
import assert from "node:assert/strict";

import {
  RuntimeDependencyValidator
} from "../../../src/storage/stage-17-runtime/runtime-dependency-validator.js";

test("rejects missing runtime dependencies", () => {
  assert.throws(
    () => RuntimeDependencyValidator.validate({}),
    /Missing runtime dependencies/
  );
});

test("accepts valid runtime dependencies", () => {
  const result = RuntimeDependencyValidator.validate({
    authorizationLifecycle: {
      authorize: async () => ({})
    },
    restoreCoordinator: {
      restore: async () => ({})
    },
    auditRecorder: {
      record: async () => true
    }
  });

  assert.equal(typeof result.clock, "function");
  assert.ok(Object.isFrozen(result));
});
