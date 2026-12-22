
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStore
} from "../../src/storage/database-restore-recovery-authorization-replay-store.js";

test("claims an authorization exactly once", async () => {
  const claims = new Set();

  const replayStore =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      clock: () => 1000,
      store: {
        putIfAbsent: async (id) => {
          if (claims.has(id)) return false;
          claims.add(id);
          return true;
        }
      }
    });

  const result = await replayStore.claim("auth-1", {
    expiresAt: 5000,
    principalId: "user-1",
    action: "database.restore",
    resourceId: "database-1",
    projectId: "project-1",
    operatorReference: "operator-1"
  });

  assert.equal(result.authorizationId, "auth-1");
  assert.equal(result.claimedAt, 1000);

  await assert.rejects(
    replayStore.claim("auth-1", { expiresAt: 5000 }),
    /replay detected/
  );
});

test("rejects an expired authorization", async () => {
  const replayStore =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      clock: () => 2000,
      store: { putIfAbsent: async () => true }
    });

  await assert.rejects(
    replayStore.claim("auth-2", { expiresAt: 1000 }),
    /expired/
  );
});

test("fails closed when persistent storage fails", async () => {
  const replayStore =
    new DatabaseRestoreRecoveryAuthorizationReplayStore({
      clock: () => 1000,
      store: {
        putIfAbsent: async () => {
          throw new Error("Storage unavailable");
        }
      }
    });

  await assert.rejects(
    replayStore.claim("auth-3", { expiresAt: 5000 }),
    /Storage unavailable/
  );
});
