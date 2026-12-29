
/*
 * BALABASE PASSWORD RESET SERVICE
 * Module: Account Recovery and Password Replacement
 * Version: 1.0.1
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { hashPassword } from "./authentication.js";

export class PasswordResetServiceError extends Error {
  constructor(
    message,
    code = "PASSWORD_RESET_SERVICE_ERROR"
  ) {
    super(message);
    this.name = "PasswordResetServiceError";
    this.code = code;
  }
}

export const PASSWORD_RESET_SERVICE_CONFIG =
  Object.freeze({
    MIN_PASSWORD_LENGTH: 12,
    MAX_PASSWORD_LENGTH: 1024
  });

export class BalaBasePasswordResetService {
  constructor({
    userStore,
    resetManager,
    sessionManager,
    refreshTokenManager = null,
    delivery
  } = {}) {
    if (
      !userStore ||
      typeof userStore.getUserByEmail !== "function" ||
      typeof userStore.updatePasswordHash !== "function"
    ) {
      throw new PasswordResetServiceError(
        "A valid user store is required.",
        "INVALID_USER_STORE"
      );
    }

    if (
      !resetManager ||
      typeof resetManager.createResetToken !== "function" ||
      typeof resetManager.consumeResetToken !== "function" ||
      typeof resetManager.invalidateUserTokens !== "function"
    ) {
      throw new PasswordResetServiceError(
        "A valid password reset manager is required.",
        "INVALID_RESET_MANAGER"
      );
    }

    if (
      !sessionManager ||
      typeof sessionManager.revokeAllSessions !== "function"
    ) {
      throw new PasswordResetServiceError(
        "A valid session manager is required.",
        "INVALID_SESSION_MANAGER"
      );
    }

    if (!refreshTokenManager || typeof refreshTokenManager.revokeAllForUser !== "function") {
      throw new PasswordResetServiceError(
        "Refresh-token revocation is required for password recovery.",
        "INVALID_REFRESH_TOKEN_MANAGER"
      );
    }

    if (
      !delivery ||
      typeof delivery.sendPasswordReset !== "function"
    ) {
      throw new PasswordResetServiceError(
        "A trusted reset delivery service is required.",
        "INVALID_DELIVERY_SERVICE"
      );
    }

    this.userStore = userStore;
    this.resetManager = resetManager;
    this.sessionManager = sessionManager;
    this.refreshTokenManager = refreshTokenManager;
    this.delivery = delivery;
  }

  normalizeEmail(email) {
    if (
      typeof email !== "string" ||
      email.length > 254
    ) {
      throw new PasswordResetServiceError(
        "A valid email address is required.",
        "INVALID_EMAIL"
      );
    }

    const normalized = email.trim().toLowerCase();

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
      throw new PasswordResetServiceError(
        "A valid email address is required.",
        "INVALID_EMAIL"
      );
    }

    return normalized;
  }

  isEmailVerified(user) {
    return Boolean(
      user &&
      (
        user.emailVerifiedAt ||
        user.email_verified_at
      )
    );
  }

  async requestPasswordReset(email) {
    const normalizedEmail = this.normalizeEmail(email);

    const publicResponse = {
      success: true,
      message:
        "If an eligible account exists, password recovery instructions will be sent."
    };

    const user = await this.userStore.getUserByEmail(
      normalizedEmail
    );

    if (
      !user ||
      !user.id ||
      user.status !== "active" ||
      !this.isEmailVerified(user)
    ) {
      return publicResponse;
    }

    const reset = await this.resetManager.createResetToken(
      user.id
    );

    try {
      await this.delivery.sendPasswordReset({
        email: normalizedEmail,
        token: reset.token,
        expiresAt: reset.expiresAt
      });
    } catch {
      await this.resetManager.invalidateUserTokens(
        user.id
      );

      return publicResponse;
    }

    return publicResponse;
  }

  validateNewPassword(password) {
    if (
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 1024
    ) {
      throw new PasswordResetServiceError(
        "The new password must contain between 12 and 1024 characters.",
        "INVALID_NEW_PASSWORD"
      );
    }
  }

  async completePasswordReset(token, newPassword) {
    this.validateNewPassword(newPassword);

    const reset = await this.resetManager.consumeResetToken(
      token
    );

    if (
      !reset ||
      typeof reset.userId !== "string" ||
      !reset.userId.trim()
    ) {
      throw new PasswordResetServiceError(
        "The password reset request is invalid or expired.",
        "INVALID_OR_EXPIRED_RESET"
      );
    }

    // Confirm the account still exists and is active.
    const user = await this.userStore.getUserById(
      reset.userId
    );

    if (!user || user.status !== "active") {
      throw new PasswordResetServiceError(
        "The password reset request is invalid or expired.",
        "INVALID_OR_EXPIRED_RESET"
      );
    }

    const passwordHash = await hashPassword(newPassword);

    // Revoke existing authentication state before committing the new
    // credential. If any revocation fails, do not change the password;
    // this avoids leaving a changed password with still-valid sessions.
    // Revoke long-lived refresh credentials first. If the session store
    // is unavailable, remaining access sessions are short-lived (15 minutes)
    // and cannot be extended with the already-revoked refresh families.
    await this.refreshTokenManager.revokeAllForUser(reset.userId);
    await this.sessionManager.revokeAllSessions(reset.userId);

    // Invalidate every outstanding recovery challenge before committing the
    // new password. If invalidation fails, retain the old credential.
    await this.resetManager.invalidateUserTokens(reset.userId);

    await this.userStore.updatePasswordHash(reset.userId, passwordHash);

    return {
      success: true,
      userId: reset.userId,
      message: "Your password has been changed successfully."
    };
  }
}
