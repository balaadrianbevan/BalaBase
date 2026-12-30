import test from "node:test";
import assert from "node:assert/strict";

import * as Runtime
  from "../../../src/storage/restore-authorization-runtime/index.js";

test("exports all runtime components", () => {
  const expected = [
    "RestoreAuthorizationRuntimeConfigValidator",
    "RestoreAuthorizationRuntimeState",
    "RestoreAuthorizationDependencyValidator",
    "RestoreAuthorizationReadinessValidator",
    "RestoreAuthorizationRuntimeHealthService",
    "RestoreAuthorizationRuntimeFactory",
    "RestoreAuthorizationRuntimeController",
    "RestoreAuthorizationRuntimeShutdown",
    "RestoreAuthorizationRuntimeRequestValidator"
  ];

  for (const name of expected) {
    assert.ok(name in Runtime, `Missing export: ${name}`);
  }
});
