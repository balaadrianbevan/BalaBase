import assert from "node:assert/strict";
import { test } from "node:test";
import { BalaBaseSessionManager, SESSION_CONFIG } from "./session-manager.js";
import { hashSessionToken } from "./authentication.js";

function makeStore(record) {
  let deleted = false;
  return {
    async create() {},
    async get() { return record; },
    async delete() { deleted = true; },
    async deleteAllForUser() {},
    get deleted() { return deleted; }
  };
}

test("session lifetime is capped at 15 minutes", () => {
  assert.equal(SESSION_CONFIG.durationMinutes, 15);
});

test("rejects legacy sessions whose stored expiry exceeds the current maximum age", async () => {
  const now = Date.now();
  const store = makeStore({
    userId: "legacy-user",
    createdAt: new Date(now - 16 * 60 * 1000).toISOString(),
    expiresAt: new Date(now + 6 * 24 * 60 * 60 * 1000).toISOString(),
    revoked: false
  });
  const manager = new BalaBaseSessionManager(store);
  const result = await manager.validateSession("legacy-session-token-12345678901234567890");
  assert.equal(result, null);
  assert.equal(store.deleted, true);
});

test("accepts a session created within the current lifetime", async () => {
  const now = Date.now();
  const store = makeStore({
    userId: "active-user",
    createdAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 14 * 60 * 1000).toISOString(),
    revoked: false
  });
  const manager = new BalaBaseSessionManager(store);
  const result = await manager.validateSession("active-session-token-12345678901234567890");
  assert.equal(result.userId, "active-user");
  assert.equal(store.deleted, false);
});
