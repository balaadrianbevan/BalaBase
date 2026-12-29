import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BalaBaseAuthenticationSystem } from "./authentication-system.js";
import { verifyPassword } from "./authentication.js";

test("authenticated password change invalidates outstanding password-reset challenges", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-reset-integration-"));
  const delivered = [];
  const paths = {
    userDatabase: path.join(directory, "users.sqlite"),
    sessionDatabase: path.join(directory, "sessions.sqlite"),
    projectDatabase: path.join(directory, "projects.sqlite"),
    refreshTokenDatabase: path.join(directory, "refresh.sqlite"),
    securityAuditDatabase: path.join(directory, "audit.sqlite"),
    passwordResetDatabase: path.join(directory, "password-resets.sqlite")
  };
  const system = new BalaBaseAuthenticationSystem({
    ...paths,
    passwordResetDelivery: {
      async sendPasswordReset(message) { delivered.push(message); }
    }
  });
  try {
    const oldPassword = "Original-Password-2026!";
    const newPassword = "Changed-Password-2026!";
    const registration = await system.registration.register({
      email: "reset-integration@balabase.test",
      password: oldPassword
    });
    system.userStore.verifyEmail(registration.user.id);

    await system.passwordReset.requestPasswordReset(registration.user.email);
    const resetToken = delivered[0].token;
    assert.ok(resetToken);

    await system.credentialManagement.changePassword({
      userId: registration.user.id,
      currentPassword: oldPassword,
      newPassword
    });

    const credentials = system.userStore.getCredentialByEmail(registration.user.email);
    assert.equal(await verifyPassword(newPassword, credentials.password_hash), true);
    await assert.rejects(
      () => system.passwordReset.completePasswordReset(
        resetToken,
        "Another-Password-2026!"
      ),
      error => error.code === "INVALID_OR_EXPIRED_RESET"
    );
  } finally {
    system.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
