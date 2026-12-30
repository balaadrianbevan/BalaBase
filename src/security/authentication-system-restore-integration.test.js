import assert from "node:assert/strict";
import { test } from "node:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { BalaBaseAuthenticationSystem } from "./authentication-system.js";
import { verifyPassword } from "./authentication.js";

function snapshotDatabase(database, destination) {
  const escaped = destination.replaceAll("'", "''");
  database.exec(`VACUUM INTO '${escaped}'`);
}

test("quiesced multi-store authentication snapshot restores sessions, tokens, verification, MFA, reset, and audit state", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-auth-restore-"));
  const sourceHostDirectory = path.join(directory, "source-host");
  const snapshotDirectory = path.join(directory, "backup-transfer");
  const replacementHostDirectory = path.join(directory, "replacement-host");
  mkdirSync(sourceHostDirectory, { recursive: true });
  mkdirSync(snapshotDirectory, { recursive: true });
  mkdirSync(replacementHostDirectory, { recursive: true });
  const encryptionKey = "a".repeat(64);
  const deliveredVerification = [];
  const deliveredReset = [];
  const sourcePaths = {
    userDatabase: path.join(sourceHostDirectory, "users.sqlite"),
    sessionDatabase: path.join(sourceHostDirectory, "sessions.sqlite"),
    projectDatabase: path.join(sourceHostDirectory, "projects.sqlite"),
    refreshTokenDatabase: path.join(sourceHostDirectory, "refresh.sqlite"),
    securityAuditDatabase: path.join(sourceHostDirectory, "audit.sqlite"),
    passwordResetDatabase: path.join(sourceHostDirectory, "password-resets.sqlite"),
    emailVerificationDatabase: path.join(sourceHostDirectory, "email-verification.sqlite"),
    mfaDatabase: path.join(sourceHostDirectory, "mfa.sqlite")
  };
  const restoredPaths = Object.fromEntries(
    Object.entries(sourcePaths).map(([key]) => [key, path.join(replacementHostDirectory, path.basename(sourcePaths[key]))])
  );
  const options = {
    mfaEncryptionKey: encryptionKey,
    requireVerifiedEmail: true,
    emailVerificationDelivery: {
      async sendEmailVerification(message) { deliveredVerification.push(message); }
    },
    passwordResetDelivery: {
      async sendPasswordReset(message) { deliveredReset.push(message); }
    }
  };
  const source = new BalaBaseAuthenticationSystem(sourcePathsAndOptions(sourcePaths, options));

  try {
    const originalPassword = "Original-Password-2026!";
    const first = await source.registration.register({
      email: "restore-verified@balabase.test",
      password: originalPassword
    });
    source.userStore.verifyEmail(first.user.id);

    const second = await source.registration.register({
      email: "restore-pending@balabase.test",
      password: originalPassword
    });
    await source.emailVerification.requestVerification(second.user.email);
    const verificationToken = deliveredVerification[0].token;

    await source.passwordReset.requestPasswordReset(first.user.email);
    const resetToken = deliveredReset[0].token;

    const login = await source.login.login({
      email: first.user.email,
      password: originalPassword,
      sessionMetadata: { deviceName: "Restore fixture" }
    });
    const refresh = source.refreshTokens.issue(first.user.id, login.session.sessionId);
    const enrollment = source.mfa.beginEnrollment(first.user.id);
    assert.ok(enrollment.secret);

    source.securityAudit.record({
      eventType: "auth.registration.succeeded",
      userId: first.user.id,
      details: { method: "password" }
    });
    source.securityAudit.record({
      eventType: "auth.email_verified",
      userId: first.user.id
    });

    const sourceStores = [
      [sourcePaths.userDatabase, source.userStore.db],
      [sourcePaths.sessionDatabase, source.sessionStore.db],
      [sourcePaths.projectDatabase, source.projectStore.db],
      [sourcePaths.refreshTokenDatabase, source.refreshTokenStore.db],
      [sourcePaths.securityAuditDatabase, source.securityAudit.db],
      [sourcePaths.passwordResetDatabase, source.passwordResetStore.db],
      [sourcePaths.emailVerificationDatabase, source.emailVerificationStore.db],
      [sourcePaths.mfaDatabase, source.mfaStore.db]
    ];
    const backupManifest = [];
    for (const [sourcePath, database] of sourceStores) {
      const backupPath = path.join(snapshotDirectory, path.basename(sourcePath));
      snapshotDatabase(database, backupPath);
      const bytes = readFileSync(backupPath);
      backupManifest.push({
        name: path.basename(sourcePath),
        sizeBytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex")
      });
      const replacementPath = path.join(replacementHostDirectory, path.basename(sourcePath));
      copyFileSync(backupPath, replacementPath, 0);
      const restoredBytes = readFileSync(replacementPath);
      assert.equal(restoredBytes.length, bytes.length, "Replacement-host database size differs from backup.");
      assert.equal(createHash("sha256").update(restoredBytes).digest("hex"), backupManifest.at(-1).sha256,
        "Replacement-host database checksum differs from backup.");
    }
    assert.equal(backupManifest.length, 8, "Every authentication store must be included in the backup manifest.");
    assert.equal(new Set(backupManifest.map(item => item.name)).size, 8, "Backup manifest contains duplicate stores.");

    source.close();
    // Reopen only the copied backup files from an isolated replacement-host directory.
    const restored = new BalaBaseAuthenticationSystem(sourcePathsAndOptions(restoredPaths, options));
    try {
      assert.deepEqual(restored.securityAudit.verifyIntegrity(), {
        valid: true,
        checkedEvents: 2,
        firstInvalidSequence: null
      });

      const existingSession = await restored.sessionManager.validateSession(login.session.token);
      assert.equal(existingSession.userId, first.user.id);

      const rotated = restored.refreshTokens.rotate(refresh.token);
      assert.equal(rotated.userId, first.user.id);
      assert.equal(rotated.sessionId, login.session.sessionId);

      const pendingMfa = restored.mfa.store.get(first.user.id);
      assert.ok(pendingMfa);
      assert.equal(pendingMfa.enabled, false);
      assert.ok(pendingMfa.encryptedSecret);

      await assert.rejects(
        () => restored.login.login({
          email: second.user.email,
          password: originalPassword
        }),
        error => error.code === "INVALID_CREDENTIALS"
      );
      const verification = await restored.emailVerification.verifyEmail(verificationToken);
      assert.equal(verification.alreadyVerified, false);
      assert.equal(verification.userId, second.user.id);

      const secondLogin = await restored.login.login({
        email: second.user.email,
        password: originalPassword
      });
      assert.equal(secondLogin.user.id, second.user.id);

      const secondRefresh = restored.refreshTokens.issue(
        second.user.id,
        secondLogin.session.sessionId
      );
      await restored.passwordReset.requestPasswordReset(second.user.email);
      const secondResetToken = deliveredReset.at(-1).token;

      await restored.accountLifecycle.disableAccount(second.user.id);
      assert.equal(await restored.sessionManager.validateSession(secondLogin.session.token), null);
      assert.throws(
        () => restored.refreshTokens.rotate(secondRefresh.token),
        error => error.code === "INVALID_REFRESH_TOKEN"
      );
      await assert.rejects(
        () => restored.passwordReset.completePasswordReset(
          secondResetToken,
          "Disabled-Account-Password-2026!"
        ),
        error => error.code === "INVALID_OR_EXPIRED_TOKEN"
      );

      await restored.accountLifecycle.enableAccount(second.user.id);
      assert.equal(await restored.sessionManager.validateSession(secondLogin.session.token), null);
      assert.throws(
        () => restored.refreshTokens.rotate(secondRefresh.token),
        error => error.code === "INVALID_REFRESH_TOKEN"
      );
      const reactivatedLogin = await restored.login.login({
        email: second.user.email,
        password: originalPassword
      });
      assert.equal(reactivatedLogin.user.id, second.user.id);

      await restored.passwordReset.completePasswordReset(
        resetToken,
        "Restored-Password-2026!"
      );
      const credentials = restored.userStore.getCredentialByEmail(first.user.email);
      assert.equal(await verifyPassword("Restored-Password-2026!", credentials.password_hash), true);
      assert.equal(await restored.sessionManager.validateSession(login.session.token), null);
      assert.equal(restored.securityAudit.verifyIntegrity().valid, true);
    } finally {
      restored.close();
    }
  } finally {
    try { source.close(); } catch {}
    rmSync(directory, { recursive: true, force: true });
  }
});

function sourcePathsAndOptions(paths, options) {
  return { ...paths, ...options };
}
