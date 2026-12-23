/*
 * BALABASE STAGE 17 OPERATION STATE TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthorizationOperationState
} from "../../src/storage/stage-17-authorization-operation-state.js";

test("operation follows valid execution transitions", () => {
  let time = 1000;

  const manager =
    new Stage17AuthorizationOperationState({
      clock: () => time++
    });

  manager.create("operation-1", "auth-1");

  manager.transition("operation-1", "authorized");
  manager.transition("operation-1", "executing");

  const completed =
    manager.transition("operation-1", "succeeded");

  assert.equal(completed.state, "succeeded");
  assert.equal(
    manager.get("operation-1").authorizationId,
    "auth-1"
  );
});

test("operation rejects invalid transitions", () => {
  const manager =
    new Stage17AuthorizationOperationState({
      clock: () => 1000
    });

  manager.create("operation-1", "auth-1");

  assert.throws(
    () => manager.transition("operation-1", "succeeded"),
    /Invalid transition/
  );
});

test("terminal operation cannot restart", () => {
  const manager =
    new Stage17AuthorizationOperationState({
      clock: () => 1000
    });

  manager.create("operation-1", "auth-1");
  manager.transition("operation-1", "denied");

  assert.throws(
    () => manager.transition("operation-1", "authorized"),
    /Invalid transition/
  );
});

test("duplicate operation identifiers are rejected", () => {
  const manager =
    new Stage17AuthorizationOperationState({
      clock: () => 1000
    });

  manager.create("operation-1", "auth-1");

  assert.throws(
    () => manager.create("operation-1", "auth-2"),
    /already exists/
  );
});
