import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationRuntimeShutdown as Shutdown }
  from "../../../src/storage/restore-authorization-runtime/runtime-shutdown.js";
import { RestoreAuthorizationRuntimeState as State }
  from "../../../src/storage/restore-authorization-runtime/runtime-state.js";

test("stops a ready runtime", async () => {
  const state = new State();
  state.transition("starting");
  state.transition("ready");

  const shutdown = new Shutdown({
    runtime: { state }
  });

  await shutdown.shutdown();

  assert.equal(state.snapshot().state, "stopped");
});

test("makes repeated shutdown calls safe", async () => {
  const state = new State();
  const shutdown = new Shutdown({
    runtime: { state }
  });

  await shutdown.shutdown();
  await shutdown.shutdown();

  assert.equal(state.snapshot().state, "stopped");
});
