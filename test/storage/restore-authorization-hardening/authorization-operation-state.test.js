import test from "node:test";
import assert from "node:assert/strict";
import { AuthorizationOperationState } from "../../../src/storage/restore-authorization-hardening/authorization-operation-state.js";

test("supports a valid authorization lifecycle", () => {
  const state = new AuthorizationOperationState();

  assert.equal(state.transition("authorized"), "authorized");
  assert.equal(state.transition("consumed"), "consumed");
  assert.equal(state.transition("completed"), "completed");
  assert.equal(state.isTerminal(), true);
});

test("rejects an invalid transition", () => {
  const state = new AuthorizationOperationState();

  assert.throws(() => state.transition("completed"));
});

test("does not allow transitions after completion", () => {
  const state = new AuthorizationOperationState();

  state.transition("denied");

  assert.throws(() => state.transition("authorized"));
});
