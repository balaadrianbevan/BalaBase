
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStore
} from "../../src/storage/database-restore-recovery-authorization-revocation-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStore
} from "../../src/storage/database-restore-recovery-authorization-replay-store.js";

function createMemoryStore() {
  const records = new Map();

  return {
    async get(key) {
      return records.get(key) ?? null;
    },

    async put(key, value) {
      if (records.has(key)) {
        throw new Error("Duplicate record");
      }

      records.set(key, value);
    },

    async putIfAbsent(key, value) {
      if (records.has(key)) {
        return false;
      }

      records.set(key, value);
      return true;
    }
  };
}

test("records authorization revocation", async () => {
  const store =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store: createMemoryStore()
    });

  await store.revoke("auth-1", {
    operatorReference: "change-1"
  });

  assert.equal(await store.isRevoked("auth-1"), true);
});

test("allows non-revoked authorization", async () => {
  const store =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store: createMemoryStore()
    });

  assert.equal(await store.isRevoked("auth-2"), false);
});

test("rejects revoked authorization", async () => {
  const store =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store: createMemoryStore()
    });

  await store.revoke("auth-3", {
    operatorReference: "change-3"
  });

  await assert.rejects(
    store.assertNotRevoked("auth-3"),
    /revoked/
  );
});

test("rejects revocation without operator reference", async () => {
  const store =
    new DatabaseRestoreRecoveryAuthorizationRevocationStore({
      store: createMemoryStore()
    });

  await assert.rejects(
    store.revoke("auth-4"),
    /operatorReference/
  );
});

test("claims authorization once", async () => {
  const store =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      store: createMemoryStore()
    });

  const result = await store.claim("auth-5", {
    expiresAt: Date.now() + 60000,
    principalId: "user-1",
    action: "database.restore",
    resourceId: "database-1",
    operatorReference: "change-5"
  });

  assert.equal(result.authorizationId, "auth-5");
});

test("rejects repeated authorization claims", async () => {
  const store =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      store: createMemoryStore()
    });

  const options = {
    expiresAt: Date.now() + 60000,
    principalId: "user-1",
    action: "database.restore",
    resourceId: "database-1",
    operatorReference: "change-6"
  };

  await store.claim("auth-6", options);

  await assert.rejects(
    store.claim("auth-6", options),
    /replay detected/
  );
});

test("rejects expired replay claims", async () => {
  const store =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      store: createMemoryStore()
    });

  await assert.rejects(
    store.claim("auth-7", {
      expiresAt: Date.now() - 1
    }),
    /expired/
  );
});
