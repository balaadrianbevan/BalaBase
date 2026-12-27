import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationReadinessValidator as Validator }
  from "../../../src/storage/restore-authorization-runtime/runtime-readiness-validator.js";
import { RestoreAuthorizationRuntimeState as State }
  from "../../../src/storage/restore-authorization-runtime/runtime-state.js";

test("reports ready runtime", () => {
  const state = new State();
  state.transition("starting");
  state.transition("ready");

  const result = Validator.validate({
    persistence: {},
    authorization: { authorizationLifecycle: {} },
    state
  });

  assert.equal(result.ready, true);
});

test("reports incomplete runtime as not ready", () => {
  const result = Validator.validate({
    persistence: {},
    authorization: {},
    state: new State()
  });

  assert.equal(result.ready, false);
});
