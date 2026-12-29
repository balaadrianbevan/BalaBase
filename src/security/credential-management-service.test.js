import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteUserStore } from "./sqlite-user-store.js";
import { BalaBaseRegistrationService } from "./registration-service.js";
import { BalaBaseCredentialManagementService } from "./credential-management-service.js";
import { verifyPassword } from "./authentication.js";

test("authenticated password change verifies old password and revokes all sessions and refresh tokens", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-credential-change-"));
  const users = new SQLiteUserStore(path.join(directory, "users.sqlite"));
  const registration = new BalaBaseRegistrationService(users);
  const password = "Original-Password-2026!";
  const user = (await registration.register({ email: "credential-change@example.test", password })).user;
  const sessions = [];
  const refresh = [];
  const service = new BalaBaseCredentialManagementService({
    userStore: users,
    sessionManager: { async revokeAllSessions(id) { sessions.push(id); } },
    refreshTokenManager: { revokeAllForUser(id) { refresh.push(id); } }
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
    const credentials = users.getCredentialByEmail(user.email);
    assert.equal(await verifyPassword("Replacement-Password-2026!", credentials.password_hash), true);
  } finally {
    users.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
