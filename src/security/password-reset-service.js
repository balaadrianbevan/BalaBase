
/*
 * BALABASE PASSWORD RESET SERVICE
 * Module: Account Recovery and Password Replacement
 * Version: 1.0.0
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

    if (
      !delivery ||
      typeof delivery.sendPasswordReset !== "function"
    ) {
      throw new PasswordResetServiceError(
        "A verified password reset delivery service is required.",
        "INVALID_DELIVERY_SERVICE"
      );
    }

    this.userStore = userStore;
    this.resetManager = resetManager;
    this.sessionManager = sessionManager;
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

    // Always return the same public response.
    // This prevents account enumeration.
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
      user.status === "disabled" ||
      !this.isEmailVerified(user)
    ) {
      return publicResponse;
    }

    const reset = await this.resetManager.createResetToken(
      user.id
    );

    try {
      // The delivery adapter must send the token only
      // to the account's verified email address.
      // Never return the raw token to the API caller.
      await this.delivery.sendPasswordReset({
        email: normalizedEmail,
        token: reset.token,
        expiresAt: reset.expiresAt
      });
    } catch {
      // Do not leave an unusable outstanding token.
      await this.resetManager.invalidateUserTokens(
        user.id
      );

      // Keep the public response generic.
      return publicResponse;
    }

    return publicResponse;
  }

  validateNewPassword(password) {
    if (
      typeof password !== "string" ||
      password.length <
        PASSWORD_RESET_SERVICE_CONFIG.MIN_PASSWORD_LENGTH ||
      password.length >
        PASSWORD_RESET_SERVICE_CONFIG.MAX_PASSWORD_LENGTH
    ) {
      throw new PasswordResetServiceError(
        "The new password must contain between 12 and 1024 characters.",
        "INVALID_NEW_PASSWORD"
      );
    }
  }

  async completePasswordReset(token, newPassword) {
    this.validateNewPassword(newPassword);

    // Consume the token before changing the password.
    // The token cannot be reused after successful consumption.
    const reset = await this.resetManager.consumeResetToken(
      token
    );

    if (!reset || !reset.userId) {
      throw new PasswordResetServiceError(
        "The password reset request is invalid or expired.",
        "INVALID_OR_EXPIRED_RESET"
      );
    }

    const user = await this.userStore.getUserByEmail
      ? null
      : null;

    // Hash the new password on the trusted backend.
    const passwordHash = await hashPassword(newPassword);

    // Update the stored password hash.
    await this.userStore.updatePasswordHash(
      reset.userId,
      passwordHash
    );

    // Revoke every existing session after password change.
    await this.sessionManager.revokeAllSessions(
      reset.userId
    );

    // Invalidate any other outstanding reset tokens.
    await this.resetManager.invalidateUserTokens(
      reset.userId
    );

    return {
      success: true,
      message: "Your password has been changed successfully."
    };
  }
}
