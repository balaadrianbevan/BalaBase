import test from "node:test";
import assert from "node:assert/strict";

import {
  RuntimeStateManager
} from "../../../src/storage/stage-17-runtime/runtime-state-manager.js";

test("tracks valid runtime transitions", () => {
  const manager = new RuntimeStateManager();

  manager.transition("starting");
  manager.transition("ready");

  assert.equal(manager.isReady(), true);
  assert.equal(manager.snapshot().state, "ready");
});

test("rejects invalid runtime transitions", () => {
  const manager = new RuntimeStateManager();

  assert.throws(
    () => manager.transition("ready"),
    /Invalid runtime transition/
  );
});

test("records runtime failure", () => {
  const manager = new RuntimeStateManager();

  manager.transition("starting");
  manager.transition("failed", "startup failure");

  assert.equal(manager.snapshot().failure, "startup failure");
});
