
/*
 * BALABASE REGISTRATION SERVICE
 * Module: Independent User Registration
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { hashPassword } from "./authentication.js";

export class RegistrationError extends Error {
  constructor(message, code = "REGISTRATION_ERROR") {
    super(message);
    this.name = "RegistrationError";
    this.code = code;
  }
}

export class BalaBaseRegistrationService {
  constructor(userStore) {
    if (
      !userStore ||
      typeof userStore.createUser !== "function" ||
      typeof userStore.getUserByEmail !== "function"
    ) {
      throw new RegistrationError(
        "A valid BalaBase user store is required.",
        "INVALID_USER_STORE"
      );
    }

    this.userStore = userStore;
  }

  validateEmail(email) {
    if (typeof email !== "string") {
      throw new RegistrationError(
        "Email must be a string.",
        "INVALID_EMAIL"
      );
    }

    const normalized = email.trim().toLowerCase();

    if (
      normalized.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
      throw new RegistrationError(
        "Enter a valid email address.",
        "INVALID_EMAIL"
      );
    }

    return normalized;
  }

  validatePassword(password) {
    if (typeof password !== "string") {
      throw new RegistrationError(
        "Password must be a string.",
        "INVALID_PASSWORD"
      );
    }

    if (password.length < 12 || password.length > 1024) {
      throw new RegistrationError(
        "Password must contain between 12 and 1024 characters.",
        "INVALID_PASSWORD"
      );
    }
  }

  async register({ email, password } = {}) {
    const normalizedEmail = this.validateEmail(email);

    this.validatePassword(password);

    // Perform password hashing before the existence check so duplicate
    // registration attempts do not skip the dominant password-hashing cost.
    const passwordHash = await hashPassword(password);

    const existingUser =
      this.userStore.getUserByEmail(normalizedEmail);

    if (existingUser) {
      throw new RegistrationError(
        "An account with this email already exists.",
        "EMAIL_ALREADY_EXISTS"
      );
    }

    try {
      const user = this.userStore.createUser({
        email: normalizedEmail,
        passwordHash
      });

      return {
        success: true,
        message: "BalaBase account created successfully.",
        user
      };
    } catch (error) {
      if (error.code === "EMAIL_ALREADY_EXISTS") {
        throw new RegistrationError(
          "An account with this email already exists.",
          "EMAIL_ALREADY_EXISTS"
        );
      }

      throw error;
    }
  }
}
