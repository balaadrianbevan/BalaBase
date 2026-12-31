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
      typeof userStore.getUserByEmail !== "function" ||
      typeof userStore.getUserByPhone !== "function"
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

  validatePhoneNumber(phoneNumber) {
    if (
      typeof phoneNumber !== "string" ||
      phoneNumber.length > 40
    ) {
      throw new RegistrationError(
        "Enter an international phone number including its country code.",
        "INVALID_PHONE_NUMBER"
      );
    }

    const normalized = phoneNumber
      .trim()
      .replace(/[\s().-]/g, "");

    if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
      throw new RegistrationError(
        "Use international E.164 format, for example +256700000000.",
        "INVALID_PHONE_NUMBER"
      );
    }

    return normalized;
  }

  validatePassword(password) {
    if (
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 1024
    ) {
      throw new RegistrationError(
        "Password must contain between 12 and 1024 characters.",
        "INVALID_PASSWORD"
      );
    }
  }

  async register({
    email,
    phoneNumber,
    password
  } = {}) {
    const normalizedEmail =
      email == null || email === ""
        ? null
        : this.validateEmail(email);

    const normalizedPhone =
      phoneNumber == null || phoneNumber === ""
        ? null
        : this.validatePhoneNumber(phoneNumber);

    if (!normalizedEmail && !normalizedPhone) {
      throw new RegistrationError(
        "Enter an email address or phone number.",
        "CONTACT_REQUIRED"
      );
    }

    this.validatePassword(password);

    // Hash before checking whether an identifier already exists so
    // duplicate attempts do not skip the dominant password-hashing cost.
    const passwordHash = await hashPassword(password);

    if (
      normalizedEmail &&
      await this.userStore.getUserByEmail(normalizedEmail)
    ) {
      throw new RegistrationError(
        "An account with this email already exists.",
        "EMAIL_ALREADY_EXISTS"
      );
    }

    if (
      normalizedPhone &&
      await this.userStore.getUserByPhone(normalizedPhone)
    ) {
      throw new RegistrationError(
        "An account with this phone number already exists.",
        "PHONE_ALREADY_EXISTS"
      );
    }

    try {
      const user = await this.userStore.createUser({
        email: normalizedEmail,
        phoneNumber: normalizedPhone,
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

      if (error.code === "PHONE_ALREADY_EXISTS") {
        throw new RegistrationError(
          "An account with this phone number already exists.",
          "PHONE_ALREADY_EXISTS"
        );
      }

      throw error;
    }
  }
}
