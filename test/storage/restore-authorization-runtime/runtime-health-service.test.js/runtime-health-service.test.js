import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationRuntimeHealthService as Health }
  from "../../../src/storage/restore-authorization-runtime/runtime-health-service.js";
import { RestoreAuthorizationRuntimeState as State }
  from "../../../src/storage/restore-authorization-runtime/runtime-state.js";

test("reports runtime health", () => {
  const state = new State();
  state.transition("starting");
  state.transition("ready");

  const health = new Health({
    runtime: {
      persistence: {},
      authorization: { authorizationLifecycle: {} },
      state
    },
    clock: () => 123
  });

  const result = health.check();

  assert.equal(result.ready, true);
  assert.equal(result.checkedAt, 123);
});

test("assertHealthy rejects unavailable runtime", () => {
  const health = new Health({
    runtime: { state: new State() }
  });

  assert.throws(() => health.assertHealthy(), /health check failed/);
});
