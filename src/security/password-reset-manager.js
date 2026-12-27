
/*
 * BALABASE PASSWORD RESET MANAGER
 * Module: Secure Password Reset Token Management
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  randomBytes,
  createHash
} from "node:crypto";

export class PasswordResetError extends Error {
  constructor(
    message,
    code = "PASSWORD_RESET_ERROR"
  ) {
    super(message);
    this.name = "PasswordResetError";
    this.code = code;
  }
}

export const PASSWORD_RESET_CONFIG = Object.freeze({
  TOKEN_BYTES: 32,
  EXPIRY_MS: 15 * 60 * 1000
});

export class BalaBasePasswordResetManager {
  constructor(resetStore) {
    if (
      !resetStore ||
      typeof resetStore.create !== "function" ||
      typeof resetStore.consume !== "function" ||
      typeof resetStore.deleteAllForUser !== "function"
    ) {
      throw new PasswordResetError(
        "A valid password reset store is required.",
        "INVALID_RESET_STORE"
      );
    }

    this.resetStore = resetStore;
  }

  validateUserId(userId) {
    if (
      typeof userId !== "string" ||
      !userId.trim() ||
      userId.length > 256
    ) {
      throw new PasswordResetError(
        "A valid user ID is required.",
        "INVALID_USER_ID"
      );
    }
  }

  hashToken(token) {
    return createHash("sha256")
      .update(token, "utf8")
      .digest("hex");
  }

  async createResetToken(userId) {
    this.validateUserId(userId);

    const token = randomBytes(
      PASSWORD_RESET_CONFIG.TOKEN_BYTES
    ).toString("base64url");

    const tokenHash = this.hashToken(token);
    const now = Date.now();
    const expiresAt =
      now + PASSWORD_RESET_CONFIG.EXPIRY_MS;

    // A new request invalidates previous reset tokens.
    await this.resetStore.deleteAllForUser(userId);

    await this.resetStore.create({
      tokenHash,
      userId,
      createdAt: now,
      expiresAt
    });

    // Return the raw token only once to the caller.
    // Never store or log the raw token.
    return {
      token,
      expiresAt
    };
  }

  async consumeResetToken(token) {
    if (
      typeof token !== "string" ||
      token.length < 40 ||
      token.length > 128 ||
      !/^[A-Za-z0-9_-]+$/.test(token)
    ) {
      throw new PasswordResetError(
        "The password reset token is invalid or expired.",
        "INVALID_OR_EXPIRED_TOKEN"
      );
    }

    const tokenHash = this.hashToken(token);

    // The store must consume atomically:
    // one token can succeed only once.
    const result = await this.resetStore.consume(
      tokenHash,
      Date.now()
    );

    if (!result || typeof result.userId !== "string") {
      throw new PasswordResetError(
        "The password reset token is invalid or expired.",
        "INVALID_OR_EXPIRED_TOKEN"
      );
    }

    return {
      userId: result.userId
    };
  }

  async invalidateUserTokens(userId) {
    this.validateUserId(userId);

    await this.resetStore.deleteAllForUser(userId);

    return {
      success: true
    };
  }
}
