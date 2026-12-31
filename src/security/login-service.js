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
    message = "Invalid email or phone number or password.",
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
      typeof userStore.getCredentialByEmail !== "function" ||
      typeof userStore.getCredentialByPhone !== "function"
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
    this.requireVerifiedPhone = options.requireVerifiedPhone === true;
    this.mfaService = options.mfaService || null;
  }

  validateIdentifier(identifier) {
    if (
      typeof identifier !== "string" ||
      !identifier.trim() ||
      identifier.length > 254
    ) {
      throw new LoginError();
    }

    const value = identifier.trim();

    if (value.includes("@")) {
      const normalizedEmail = value.toLowerCase();

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        throw new LoginError();
      }

      return {
        type: "email",
        value: normalizedEmail
      };
    }

    const normalizedPhone = value.replace(/[\s().-]/g, "");

    if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) {
      throw new LoginError();
    }

    return {
      type: "phone",
      value: normalizedPhone
    };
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

  async verifyPrimaryAuthentication({
    userId,
    password
  } = {}) {
    if (typeof userId !== "string" || !userId.trim()) {
      throw new LoginError();
    }

    this.validatePassword(password);

    const user = await this.userStore.getUserById(userId);

    if (!user || user.status !== "active") {
      throw new LoginError();
    }

    const credentials = user.email
      ? await this.userStore.getCredentialByEmail(user.email)
      : await this.userStore.getCredentialByPhone(user.phoneNumber);

    if (!credentials || credentials.id !== userId) {
      throw new LoginError();
    }

    const passwordMatches = await verifyPassword(
      password,
      credentials.password_hash
    );

    if (!passwordMatches) {
      throw new LoginError();
    }

    return true;
  }

  async login({
    email,
    phoneNumber,
    identifier,
    password,
    mfaCode,
    sessionMetadata = {}
  } = {}) {
    const identity = this.validateIdentifier(
      identifier ?? email ?? phoneNumber
    );

    this.validatePassword(password);

    const credentials = identity.type === "email"
      ? await this.userStore.getCredentialByEmail(identity.value)
      : await this.userStore.getCredentialByPhone(identity.value);

    if (!credentials) {
      // Perform the same scrypt work for unknown accounts so the
      // obvious timing difference does not reveal account existence.
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      throw new LoginError();
    }

    const passwordMatches = await verifyPassword(
      password,
      credentials.password_hash
    );

    if (!passwordMatches || credentials.status !== "active") {
      const error = new LoginError();
      error.userId = credentials.id;
      throw error;
    }

    if (
      identity.type === "email" &&
      this.requireVerifiedEmail &&
      !credentials.email_verified_at
    ) {
      throw new LoginError();
    }

    if (
      identity.type === "phone" &&
      this.requireVerifiedPhone &&
      !credentials.phone_verified_at
    ) {
      throw new LoginError();
    }

    if (this.mfaService) {
      const mfaCredential = this.mfaService.store.get(credentials.id);

      if (mfaCredential?.enabled) {
        if (
          typeof mfaCode !== "string" ||
          !this.mfaService.verifySecondFactor(credentials.id, mfaCode)
        ) {
          const error = new LoginError(
            "An additional authentication factor is required.",
            "MFA_REQUIRED"
          );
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
        email: credentials.email ?? null,
        phoneNumber: credentials.phone_number ?? null
      },
      session: {
        token: session.token,
        sessionId: session.sessionId,
        expiresAt: session.expiresAt
      }
    };
  }
}
