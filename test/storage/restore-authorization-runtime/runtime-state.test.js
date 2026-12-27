import test from "node:test";
import assert from "node:assert/strict";

import { RestoreAuthorizationRuntimeState as State }
  from "../../../src/storage/restore-authorization-runtime/runtime-state.js";

test("supports startup and ready transitions", () => {
  const state = new State();

  state.transition("starting");
  state.transition("ready");

  assert.equal(state.isReady(), true);
});

test("rejects invalid transitions", () => {
  const state = new State();

  assert.throws(() => state.transition("ready"), /Invalid runtime transition/);
});

test("returns immutable snapshots", () => {
  const state = new State();
  const snapshot = state.snapshot();

  assert.equal(Object.isFrozen(snapshot), true);
});
