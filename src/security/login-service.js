
/*
 * BALABASE LOGIN SERVICE
 * Module: Independent User Authentication
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { verifyPassword } from "./authentication.js";

const DUMMY_PASSWORD_HASH =
  `balabase-scrypt-v1${"0".repeat(32)}${"0".repeat(128)}`;

export class LoginError extends Error {
  constructor(
    message = "Invalid email or password.",
    code = "INVALID_CREDENTIALS"
  ) {
    super(message);
    this.name = "LoginError";
    this.code = code;
  }
}

export class BalaBaseLoginService {
  constructor(userStore, sessionManager, options = {}) {
    if (
      !userStore ||
      typeof userStore.getCredentialByEmail !== "function"
    ) {
      throw new LoginError(
        "A valid user store is required.",
        "INVALID_USER_STORE"
      );
    }

    if (
      !sessionManager ||
      typeof sessionManager.createSession !== "function"
    ) {
      throw new LoginError(
        "A valid session manager is required.",
        "INVALID_SESSION_MANAGER"
      );
    }

    this.userStore = userStore;
    this.sessionManager = sessionManager;
    this.requireVerifiedEmail = options.requireVerifiedEmail === true;
    this.mfaService = options.mfaService || null;
  }

  validateEmail(email) {
    if (typeof email !== "string") {
      throw new LoginError();
    }

    const normalized = email.trim().toLowerCase();

    if (
      normalized.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
      throw new LoginError();
    }

    return normalized;
  }

  validatePassword(password) {
    if (
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 1024
    ) {
      throw new LoginError();
    }
  }

  async verifyPrimaryAuthentication({ userId, password, mfaCode } = {}) {
    if (typeof userId !== "string" || !userId.trim()) throw new LoginError();
    this.validatePassword(password);
    const user = this.userStore.getUserById(userId);
    if (!user || user.status !== "active") throw new LoginError();
    const credentials = this.userStore.getCredentialByEmail(user.email);
    if (!credentials || credentials.id !== userId) throw new LoginError();
    const matches = await verifyPassword(password, credentials.password_hash);
    if (!matches) throw new LoginError();
    return true;
  }

  async login({ email, password, mfaCode, sessionMetadata = {} } = {}) {
    const normalizedEmail = this.validateEmail(email);
    this.validatePassword(password);

    const credentials =
      this.userStore.getCredentialByEmail(normalizedEmail);

    if (!credentials) {
      // Perform the same scrypt work for unknown accounts so the obvious
      // timing difference does not reveal whether an email is registered.
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      throw new LoginError();
    }

    const passwordMatches = await verifyPassword(
      password,
      credentials.password_hash
    );

    if (
      !passwordMatches ||
      credentials.status !== "active"
    ) {
      const error = new LoginError();
      error.userId = credentials.id;
      throw error;
    }

    if (
      this.requireVerifiedEmail &&
      !credentials.email_verified_at
    ) {
      throw new LoginError();
    }

    if (this.mfaService) {
      const mfaCredential = this.mfaService.store.get(credentials.id);
      if (mfaCredential?.enabled) {
        if (typeof mfaCode !== "string" || !this.mfaService.verifySecondFactor(credentials.id, mfaCode)) {
          const error = new LoginError("An additional authentication factor is required.", "MFA_REQUIRED");
          error.userId = credentials.id;
          throw error;
        }
      }
    }

    const session = await this.sessionManager.createSession(
      credentials.id,
      sessionMetadata
    );

    return {
      success: true,
      message: "Login successful.",
      user: {
        id: credentials.id,
        email: credentials.email
      },
      session: {
        token: session.token,
        sessionId: session.sessionId,
        expiresAt: session.expiresAt
      }
    };
  }
}
