import assert from "node:assert/strict";
import { test } from "node:test";
import { BalaBaseAccountLifecycleService } from "./account-lifecycle-service.js";

function createEnvironment(status = "active", overrides = {}) {
  const user = { id: "lifecycle-user", email: "lifecycle@example.test", status };
  const order = [];
  const events = [];
  const userStore = {
    getUserById(id) { return id === user.id ? { ...user } : null; },
    updateStatus(id, nextStatus) {
      assert.equal(id, user.id);
      order.push(`status:${nextStatus}`);
      user.status = nextStatus;
      return { ...user };
    }
  };
  const refreshTokenManager = {
    async revokeAllForUser(id) {
      order.push("refresh");
      if (overrides.refreshError) throw overrides.refreshError;
      assert.equal(id, user.id);
      return 1;
    }
  };
  const sessionAdministration = {
    async revokeAllSessionsForUser(id) {
      order.push("sessions");
      if (overrides.sessionError) throw overrides.sessionError;
      assert.equal(id, user.id);
      return 1;
    }
  };
  const resetManager = {
    async invalidateUserTokens(id) {
      order.push("reset-tokens");
      if (overrides.resetError) throw overrides.resetError;
      assert.equal(id, user.id);
    }
  };
  const securityAudit = {
    record(event) {
      order.push("audit");
      if (overrides.auditError) throw overrides.auditError;
      events.push(event);
    }
  };
  return {
    user,
    order,
    events,
    service: new BalaBaseAccountLifecycleService({
      userStore,
      refreshTokenManager,
      sessionAdministration,
      resetManager,
      securityAudit
    })
  };
}

test("disable account blocks authentication before revoking all credentials", async () => {
  const env = createEnvironment("active");
  const result = await env.service.disableAccount(env.user.id);
  assert.equal(result.status, "disabled");
  assert.equal(env.user.status, "disabled");
  assert.deepEqual(env.order, ["status:disabled", "refresh", "sessions", "reset-tokens", "audit"]);
  assert.equal(env.events[0].eventType, "auth.account.disabled");
});

test("account remains disabled when refresh revocation fails", async () => {
  const env = createEnvironment("active", { refreshError: new Error("refresh store unavailable") });
  await assert.rejects(() => env.service.disableAccount(env.user.id), /refresh store unavailable/);
  assert.equal(env.user.status, "disabled");
  assert.deepEqual(env.order, ["status:disabled", "refresh"]);
});

test("reactivation revokes all old credentials before enabling the account", async () => {
  const env = createEnvironment("disabled");
  const result = await env.service.enableAccount(env.user.id);
  assert.equal(result.status, "active");
  assert.equal(env.user.status, "active");
  assert.deepEqual(env.order, ["refresh", "sessions", "reset-tokens", "status:active", "audit"]);
  assert.equal(env.events[0].eventType, "auth.account.enabled");
});

test("account remains disabled when reactivation revocation fails", async () => {
  const env = createEnvironment("disabled", { sessionError: new Error("session store unavailable") });
  await assert.rejects(() => env.service.enableAccount(env.user.id), /session store unavailable/);
  assert.equal(env.user.status, "disabled");
  assert.deepEqual(env.order, ["refresh", "sessions"]);
});

test("reactivation rolls back to disabled if its audit event cannot be persisted", async () => {
  const env = createEnvironment("disabled", { auditError: new Error("audit store unavailable") });
  await assert.rejects(() => env.service.enableAccount(env.user.id), /audit store unavailable/);
  assert.equal(env.user.status, "disabled");
  assert.deepEqual(env.order, ["refresh", "sessions", "reset-tokens", "status:active", "audit", "status:disabled"]);
});

test("account remains disabled when reset-token invalidation fails", async () => {
  const env = createEnvironment("disabled", { resetError: new Error("reset store unavailable") });
  await assert.rejects(() => env.service.enableAccount(env.user.id), /reset store unavailable/);
  assert.equal(env.user.status, "disabled");
  assert.deepEqual(env.order, ["refresh", "sessions", "reset-tokens"]);
});

test("reject account lifecycle operations for unknown users", async () => {
  const env = createEnvironment("active");
  await assert.rejects(
    () => env.service.disableAccount("missing-user"),
    error => error.code === "USER_NOT_FOUND"
  );
});
