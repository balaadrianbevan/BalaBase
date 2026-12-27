/*
 * BALABASE AUTHORIZATION REPLAY STORE TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStore
} from "../../src/storage/database-restore-recovery-authorization-replay-store.js";

function createStore() {
  const records = new Map();

  return {
    records,
    store: {
      putIfAbsent: async (id, record) => {
        if (records.has(id)) {
          return false;
        }

        records.set(id, record);
        return true;
      }
    }
  };
}

const options = {
  expiresAt: 5000,
  principalId: "user-1",
  action: "database.restore",
  resourceId: "database-1",
  projectId: "project-1",
  operatorReference: "maintenance-1"
};

test("replay store claims an unused authorization", async () => {
  const { store, records } = createStore();

  const replay =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      store,
      clock: () => 1000
    });

  const result = await replay.claim(
    "authorization-1",
    options
  );

  assert.equal(result.authorizationId, "authorization-1");
  assert.equal(records.size, 1);
});

test("replay store rejects a repeated authorization", async () => {
  const { store } = createStore();

  const replay =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      store,
      clock: () => 1000
    });

  await replay.claim("authorization-1", options);

  await assert.rejects(
    () => replay.claim("authorization-1", options),
    /replay detected/
  );
});

test("replay store rejects expired authorization", async () => {
  const { store } = createStore();

  const replay =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      store,
      clock: () => 6000
    });

  await assert.rejects(
    () => replay.claim("authorization-1", options),
    /expired/
  );
});

test("replay store requires an atomic persistence interface", () => {
  assert.throws(
    () => new DatabaseRestoreRecoveryAuthorizationReplayStore({
      store: {}
    }),
    /Atomic persistent replay storage/
  );
});
