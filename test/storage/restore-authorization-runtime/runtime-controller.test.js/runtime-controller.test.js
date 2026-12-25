import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationRuntimeController as Controller }
  from "../../../src/storage/restore-authorization-runtime/runtime-controller.js";
import { RestoreAuthorizationRuntimeState as State }
  from "../../../src/storage/restore-authorization-runtime/runtime-state.js";

function readyRuntime() {
  const state = new State();
  state.transition("starting");
  state.transition("ready");

  return {
    persistence: {},
    authorization: {
      authorizationLifecycle: {},
      restoreEnforcer: {}
    },
    state
  };
}

test("returns authorization lifecycle when ready", () => {
  const runtime = readyRuntime();
  const controller = new Controller({ runtime });

  assert.equal(
    controller.getAuthorizationLifecycle(),
    runtime.authorization.authorizationLifecycle
  );
});

test("blocks access when runtime is not ready", () => {
  const runtime = {
    persistence: {},
    authorization: {},
    state: new State()
  };

  const controller = new Controller({ runtime });

  assert.throws(() => controller.getAuthorizationLifecycle());
});
