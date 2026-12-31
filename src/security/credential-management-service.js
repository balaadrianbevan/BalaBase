/*
 * BALABASE CREDENTIAL MANAGEMENT
 * Authenticated password change with step-up verification and global session revocation.
 */
import { hashPassword, verifyPassword } from "./authentication.js";

export class CredentialManagementError extends Error {
  constructor(message = "Credential change could not be completed.", code = "CREDENTIAL_MANAGEMENT_ERROR") {
    super(message);
    this.name = "CredentialManagementError";
    this.code = code;
  }
}

export class BalaBaseCredentialManagementService {
  constructor({ userStore, sessionManager, refreshTokenManager = null, resetManager = null, mfaService = null } = {}) {
    if (!userStore || typeof userStore.getUserById !== "function" ||
        typeof userStore.getCredentialByEmail !== "function" ||
        typeof userStore.updatePasswordHash !== "function") {
      throw new CredentialManagementError("A valid user store is required.", "INVALID_USER_STORE");
    }
    if (!sessionManager || typeof sessionManager.revokeAllSessions !== "function") {
      throw new CredentialManagementError("A session revocation service is required.", "INVALID_SESSION_MANAGER");
    }
    if (!refreshTokenManager || typeof refreshTokenManager.revokeAllForUser !== "function") {
      throw new CredentialManagementError("Refresh-token revocation is required for password changes.", "INVALID_REFRESH_TOKEN_MANAGER");
    }
    this.userStore = userStore;
    this.sessionManager = sessionManager;
    if (resetManager && typeof resetManager.invalidateUserTokens !== "function") {
      throw new CredentialManagementError("A valid password-reset invalidation service is required.", "INVALID_RESET_MANAGER");
    }
    this.refreshTokenManager = refreshTokenManager;
    this.resetManager = resetManager;
    this.mfaService = mfaService;
  }

  validatePassword(password) {
    if (typeof password !== "string" || password.length < 12 || password.length > 1024) {
      throw new CredentialManagementError("Passwords must contain between 12 and 1024 characters.", "INVALID_NEW_PASSWORD");
    }
  }

  async changePassword({ userId, currentPassword, newPassword, mfaCode } = {}) {
    if (typeof userId !== "string" || !userId.trim()) {
      throw new CredentialManagementError("Authentication is required.", "INVALID_CREDENTIALS");
    }
    this.validatePassword(currentPassword);
    this.validatePassword(newPassword);
    if (currentPassword === newPassword) {
      throw new CredentialManagementError("Choose a password different from the current password.", "PASSWORD_UNCHANGED");
    }
    const user = await this.userStore.getUserById(userId);
    if (!user || user.status !== "active") {
      throw new CredentialManagementError("Authentication is required.", "INVALID_CREDENTIALS");
    }
    const credentials = await this.userStore.getCredentialByEmail(user.email);
    if (!credentials || credentials.id !== userId ||
        !(await verifyPassword(currentPassword, credentials.password_hash))) {
      throw new CredentialManagementError("Current credentials are invalid.", "INVALID_CREDENTIALS");
    }
    if (this.mfaService) {
      const mfaCredential = this.mfaService.store.get(userId);
      if (mfaCredential?.enabled &&
          (typeof mfaCode !== "string" || !this.mfaService.verifySecondFactor(userId, mfaCode))) {
        throw new CredentialManagementError("A valid second factor is required.", "MFA_REQUIRED");
      }
    }
    const passwordHash = await hashPassword(newPassword);

    // Invalidate every existing authentication path before changing the
    // credential. A revocation failure must leave the old password intact.
    // Revoke long-lived refresh credentials first. If the session store
    // is unavailable, remaining access sessions are short-lived (15 minutes)
    // and cannot be extended with the already-revoked refresh families.
    await this.refreshTokenManager.revokeAllForUser(userId);
    await this.sessionManager.revokeAllSessions(userId);
    await this.resetManager?.invalidateUserTokens(userId);
    await this.userStore.updatePasswordHash(userId, passwordHash);
    return { success: true, userId, message: "Password changed. Sign in again on your devices." };
  }
}
