import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteUserStore } from "./sqlite-user-store.js";
import { BalaBaseRegistrationService } from "./registration-service.js";
import { BalaBaseCredentialManagementService } from "./credential-management-service.js";
import { verifyPassword } from "./authentication.js";

test("password change rejects missing refresh-token revocation service", () => {
  assert.throws(() => new BalaBaseCredentialManagementService({
    userStore: {
      getUserById() {},
      getCredentialByEmail() {},
      updatePasswordHash() {}
    },
    sessionManager: { async revokeAllSessions() {} }
  }), error => error.code === "INVALID_REFRESH_TOKEN_MANAGER");
});

test("authenticated password change verifies old password and revokes all sessions and refresh tokens", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-credential-change-"));
  const users = new SQLiteUserStore(path.join(directory, "users.sqlite"));
  const registration = new BalaBaseRegistrationService(users);
  const password = "Original-Password-2026!";
  const user = (await registration.register({ email: "credential-change@example.test", password })).user;
  const sessions = [];
  const refresh = [];
  const revocationOrder = [];
  const service = new BalaBaseCredentialManagementService({
    userStore: users,
    sessionManager: { async revokeAllSessions(id) { revocationOrder.push("sessions"); sessions.push(id); } },
    refreshTokenManager: { revokeAllForUser(id) { revocationOrder.push("refresh"); refresh.push(id); } }
  });
  try {
    await assert.rejects(
      service.changePassword({ userId: user.id, currentPassword: "Wrong-Password-2026!", newPassword: "Replacement-Password-2026!" }),
      error => error.code === "INVALID_CREDENTIALS"
    );
    const result = await service.changePassword({
      userId: user.id,
      currentPassword: password,
      newPassword: "Replacement-Password-2026!"
    });
    assert.equal(result.success, true);
    assert.deepEqual(sessions, [user.id]);
    assert.deepEqual(refresh, [user.id]);
    assert.deepEqual(revocationOrder, ["refresh", "sessions"]);
    const credentials = users.getCredentialByEmail(user.email);
    assert.equal(await verifyPassword("Replacement-Password-2026!", credentials.password_hash), true);
  } finally {
    users.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("invalidate outstanding reset challenges before committing a changed password", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-credential-reset-invalidation-"));
  const users = new SQLiteUserStore(path.join(directory, "users.sqlite"));
  const registration = new BalaBaseRegistrationService(users);
  const password = "Original-Password-2026!";
  const user = (await registration.register({ email: "reset-invalidation@example.test", password })).user;
  const order = [];
  const service = new BalaBaseCredentialManagementService({
    userStore: users,
    sessionManager: { async revokeAllSessions() { order.push("sessions"); } },
    refreshTokenManager: { async revokeAllForUser() { order.push("refresh"); } },
    resetManager: { async invalidateUserTokens(id) { order.push("reset-tokens"); assert.equal(id, user.id); } }
  });
  try {
    await service.changePassword({
      userId: user.id,
      currentPassword: password,
      newPassword: "Replacement-Password-2026!"
    });
    assert.deepEqual(order, ["refresh", "sessions", "reset-tokens"]);
    const credentials = users.getCredentialByEmail(user.email);
    assert.equal(await verifyPassword("Replacement-Password-2026!", credentials.password_hash), true);
  } finally {
    users.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("preserve old password when reset-token invalidation fails during password change", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-credential-reset-failure-"));
  const users = new SQLiteUserStore(path.join(directory, "users.sqlite"));
  const registration = new BalaBaseRegistrationService(users);
  const password = "Original-Password-2026!";
  const user = (await registration.register({ email: "reset-failure@example.test", password })).user;
  const service = new BalaBaseCredentialManagementService({
    userStore: users,
    sessionManager: { async revokeAllSessions() {} },
    refreshTokenManager: { async revokeAllForUser() {} },
    resetManager: { async invalidateUserTokens() { throw new Error("reset token store unavailable"); } }
  });
  try {
    await assert.rejects(
      () => service.changePassword({
        userId: user.id,
        currentPassword: password,
        newPassword: "Replacement-Password-2026!"
      }),
      /reset token store unavailable/
    );
    const credentials = users.getCredentialByEmail(user.email);
    assert.equal(await verifyPassword(password, credentials.password_hash), true);
    assert.equal(await verifyPassword("Replacement-Password-2026!", credentials.password_hash), false);
  } finally {
    users.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("password remains unchanged when session revocation fails", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-credential-revoke-failure-"));
  const users = new SQLiteUserStore(path.join(directory, "users.sqlite"));
  const registration = new BalaBaseRegistrationService(users);
  const password = "Original-Password-2026!";
  const user = (await registration.register({ email: "revoke-failure@example.test", password })).user;
  const revokedRefreshFamilies = [];
  const service = new BalaBaseCredentialManagementService({
    userStore: users,
    sessionManager: { async revokeAllSessions() { throw new Error("session store unavailable"); } },
    refreshTokenManager: { revokeAllForUser(id) { revokedRefreshFamilies.push(id); return 1; } }
  });
  try {
    await assert.rejects(
      service.changePassword({ userId: user.id, currentPassword: password, newPassword: "Replacement-Password-2026!" }),
      /session store unavailable/
    );
    assert.deepEqual(revokedRefreshFamilies, [user.id]);
    const credentials = users.getCredentialByEmail(user.email);
    assert.equal(await verifyPassword(password, credentials.password_hash), true);
    assert.equal(await verifyPassword("Replacement-Password-2026!", credentials.password_hash), false);
  } finally {
    users.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test("password remains unchanged when refresh-token revocation fails", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-credential-refresh-failure-"));
  const users = new SQLiteUserStore(path.join(directory, "users.sqlite"));
  const registration = new BalaBaseRegistrationService(users);
  const password = "Original-Password-2026!";
  const user = (await registration.register({ email: "refresh-revoke-failure@example.test", password })).user;
  const revokedSessions = [];
  const service = new BalaBaseCredentialManagementService({
    userStore: users,
    sessionManager: { async revokeAllSessions(id) { revokedSessions.push(id); } },
    refreshTokenManager: { async revokeAllForUser() { throw new Error("refresh store unavailable"); } }
  });
  try {
    await assert.rejects(
      service.changePassword({ userId: user.id, currentPassword: password, newPassword: "Replacement-Password-2026!" }),
      /refresh store unavailable/
    );
    assert.deepEqual(revokedSessions, []);
    const credentials = users.getCredentialByEmail(user.email);
    assert.equal(await verifyPassword(password, credentials.password_hash), true);
    assert.equal(await verifyPassword("Replacement-Password-2026!", credentials.password_hash), false);
  } finally {
    users.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
