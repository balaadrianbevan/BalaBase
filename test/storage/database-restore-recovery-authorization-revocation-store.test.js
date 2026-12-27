/*
 * BALABASE AUTHORIZATION REVOCATION STORE TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStore
} from "../../src/storage/database-restore-recovery-authorization-revocation-store.js";

function createStore() {
  const records = new Map();

  return {
    records,
    store: {
      get: async id => records.get(id) ?? null,
      put: async (id, record) => records.set(id, record)
    }
  };
}

test("revocation is persisted and verified", async () => {
  const { records, store } = createStore();

  const revocations =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store,
      clock: () => 1000
    });

  const result = await revocations.revoke(
    "authorization-1",
    {
      operatorReference: "security-review",
      reason: "Policy change"
    }
  );

  assert.equal(result.revoked, true);
  assert.equal(records.size, 1);
});

test("revocation lookup identifies revoked authorization", async () => {
  const { store } = createStore();

  const revocations =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store,
      clock: () => 1000
    });

  await revocations.revoke(
    "authorization-1",
    { operatorReference: "security-review" }
  );

  assert.equal(
    await revocations.isRevoked("authorization-1"),
    true
  );
});

test("assertNotRevoked rejects a revoked authorization", async () => {
  const { store } = createStore();

  const revocations =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store,
      clock: () => 1000
    });

  await revocations.revoke(
    "authorization-1",
    { operatorReference: "security-review" }
  );

  await assert.rejects(
    () => revocations.assertNotRevoked("authorization-1"),
    /revoked/
  );
});

test("revocation rejects missing operator reference", async () => {
  const { store } = createStore();

  const revocations =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store,
      clock: () => 1000
    });

  await assert.rejects(
    () => revocations.revoke("authorization-1", {}),
    /operatorReference/
  );
});
