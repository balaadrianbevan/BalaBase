/*
 * BALABASE SQLITE USER STORE
 * Module: Independent User Account Storage
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Storage: SQLite
 * Purpose: Store and retrieve independent BalaBase accounts.
 */

import { DatabaseSync } from "node:sqlite";
import {
  mkdirSync,
  chmodSync
} from "node:fs";
import {
  dirname,
  resolve
} from "node:path";
import { randomUUID } from "node:crypto";

export class UserStoreError extends Error {
  constructor(message, code = "USER_STORE_ERROR") {
    super(message);
    this.name = "UserStoreError";
    this.code = code;
  }
}

export class SQLiteUserStore {
  constructor(databasePath = "./data/balabase-users.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new UserStoreError(
        "A valid database path is required."
      );
    }

    this.databasePath = databasePath;

    if (databasePath !== ":memory:") {
      const fullPath = resolve(databasePath);

      mkdirSync(dirname(fullPath), {
        recursive: true,
        mode: 0o700
      });

      this.databasePath = fullPath;
    }

    this.db = new DatabaseSync(this.databasePath);

    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");

    this.initialize();

    if (this.databasePath !== ":memory:") {
      try {
        chmodSync(this.databasePath, 0o600);
      } catch {
        // File permission support depends on the operating system.
      }
    }
  }

  initialize() {
    const columns = this.db.prepare(
      "PRAGMA table_info(users)"
    ).all();

    if (columns.length === 0) {
      this.db.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          email TEXT,
          normalized_email TEXT,
          phone_number TEXT,
          normalized_phone_number TEXT,
          password_hash TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active'
            CHECK (status IN ('active', 'disabled')),
          email_verified_at INTEGER,
          phone_verified_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    } else {
      const columnsByName = new Map(
        columns.map(column => [column.name, column])
      );

      const requiresLegacyRebuild =
        columnsByName.get("email")?.notnull ||
        columnsByName.get("normalized_email")?.notnull;

      if (requiresLegacyRebuild) {
        // Preserve every existing account field while removing the old
        // NOT NULL email constraint so phone-only identities are possible.
        this.db.exec("BEGIN IMMEDIATE;");

        try {
          this.db.exec(`
            CREATE TABLE users_migrating (
              id TEXT PRIMARY KEY,
              email TEXT,
              normalized_email TEXT,
              phone_number TEXT,
              normalized_phone_number TEXT,
              password_hash TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'active'
                CHECK (status IN ('active', 'disabled')),
              email_verified_at INTEGER,
              phone_verified_at INTEGER,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );

            INSERT INTO users_migrating (
              id,
              email,
              normalized_email,
              password_hash,
              status,
              email_verified_at,
              created_at,
              updated_at
            )
            SELECT
              id,
              email,
              normalized_email,
              password_hash,
              status,
              email_verified_at,
              created_at,
              updated_at
            FROM users;

            DROP TABLE users;
            ALTER TABLE users_migrating RENAME TO users;
          `);

          this.db.exec("COMMIT;");
        } catch (error) {
          try {
            this.db.exec("ROLLBACK;");
          } catch {
            // Preserve the original migration error.
          }

          throw error;
        }
      } else {
        const existingColumns = new Set(
          columns.map(column => column.name)
        );

        const optionalColumns = [
          ["phone_number", "TEXT"],
          ["normalized_phone_number", "TEXT"],
          ["phone_verified_at", "INTEGER"]
        ];

        for (const [name, type] of optionalColumns) {
          if (!existingColumns.has(name)) {
            this.db.exec(
              `ALTER TABLE users ADD COLUMN ${name} ${type};`
            );
          }
        }
      }
    }

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_normalized_email
      ON users(normalized_email)
      WHERE normalized_email IS NOT NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_normalized_phone
      ON users(normalized_phone_number)
      WHERE normalized_phone_number IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_users_status
      ON users(status);

      CREATE INDEX IF NOT EXISTS idx_users_created_at
      ON users(created_at);
    `);
  }

  normalizeEmail(email) {
    if (typeof email !== "string") {
      throw new UserStoreError(
        "Email must be a string.",
        "INVALID_EMAIL"
      );
    }

    const normalized = email.trim().toLowerCase();

    if (
      normalized.length > 254 ||
      !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(normalized)
    ) {
      throw new UserStoreError(
        "A valid email address is required.",
        "INVALID_EMAIL"
      );
    }

    return normalized;
  }

  normalizePhoneNumber(phoneNumber) {
    if (
      typeof phoneNumber !== "string" ||
      phoneNumber.length > 40
    ) {
      throw new UserStoreError(
        "Use international phone format, for example +256700000000.",
        "INVALID_PHONE_NUMBER"
      );
    }

    const normalized = phoneNumber
      .trim()
      .replace(/[\\s().-]/g, "");

    if (!/^\\+[1-9]\\d{7,14}$/.test(normalized)) {
      throw new UserStoreError(
        "Use international E.164 format with a country code.",
        "INVALID_PHONE_NUMBER"
      );
    }

    return normalized;
  }

  validatePasswordHash(passwordHash) {
    if (
      typeof passwordHash !== "string" ||
      !/^balabase-scrypt-v1\\$[a-f0-9]{32}\\$[a-f0-9]{128}$/.test(passwordHash)
    ) {
      throw new UserStoreError(
        "A valid BalaBase password hash is required.",
        "INVALID_PASSWORD_HASH"
      );
    }
  }

  publicUser(row) {
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      email: row.email ?? null,
      phoneNumber: row.phone_number ?? null,
      status: row.status,
      emailVerified: row.email_verified_at !== null,
      emailVerifiedAt: row.email_verified_at ?? null,
      phoneVerified: row.phone_verified_at !== null,
      phoneVerifiedAt: row.phone_verified_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  createUser({
    email = null,
    phoneNumber = null,
    passwordHash
  } = {}) {
    const normalizedEmail =
      email == null || email === ""
        ? null
        : this.normalizeEmail(email);

    const normalizedPhone =
      phoneNumber == null || phoneNumber === ""
        ? null
        : this.normalizePhoneNumber(phoneNumber);

    if (!normalizedEmail && !normalizedPhone) {
      throw new UserStoreError(
        "An email address or phone number is required.",
        "CONTACT_REQUIRED"
      );
    }

    this.validatePasswordHash(passwordHash);

    const now = Date.now();
    const id = randomUUID();

    try {
      this.db.prepare(`
        INSERT INTO users (
          id,
          email,
          normalized_email,
          phone_number,
          normalized_phone_number,
          password_hash,
          status,
          created_at,
          updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `).run(
        id,
        normalizedEmail ? email.trim() : null,
        normalizedEmail,
        normalizedPhone,
        normalizedPhone,
        passwordHash,
        now,
        now
      );
    } catch (error) {
      if (String(error.message).includes("UNIQUE constraint failed")) {
        if (
          normalizedPhone &&
          this.getUserByPhone(normalizedPhone)
        ) {
          throw new UserStoreError(
            "An account with this phone number already exists.",
            "PHONE_ALREADY_EXISTS"
          );
        }

        if (
          normalizedEmail &&
          this.getUserByEmail(normalizedEmail)
        ) {
          throw new UserStoreError(
            "An account with this email already exists.",
            "EMAIL_ALREADY_EXISTS"
          );
        }
      }

      throw error;
    }

    return this.getUserById(id);
  }

  getUserById(userId) {
    if (typeof userId !== "string" || !userId.trim()) {
      throw new UserStoreError(
        "A valid user ID is required.",
        "INVALID_USER_ID"
      );
    }

    const row = this.db.prepare(`
      SELECT
        id,
        email,
        phone_number,
        status,
        email_verified_at,
        phone_verified_at,
        created_at,
        updated_at
      FROM users
      WHERE id = ?
    `).get(userId);

    return this.publicUser(row);
  }

  getUserByEmail(email) {
    const normalizedEmail = this.normalizeEmail(email);

    const row = this.db.prepare(`
      SELECT
        id,
        email,
        phone_number,
        status,
        email_verified_at,
        phone_verified_at,
        created_at,
        updated_at
      FROM users
      WHERE normalized_email = ?
    `).get(normalizedEmail);

    return this.publicUser(row);
  }

  getUserByPhone(phoneNumber) {
    const normalizedPhone = this.normalizePhoneNumber(phoneNumber);

    const row = this.db.prepare(`
      SELECT
        id,
        email,
        phone_number,
        status,
        email_verified_at,
        phone_verified_at,
        created_at,
        updated_at
      FROM users
      WHERE normalized_phone_number = ?
    `).get(normalizedPhone);

    return this.publicUser(row);
  }

  getCredentialByEmail(email) {
    const normalizedEmail = this.normalizeEmail(email);

    return this.db.prepare(`
      SELECT
        id,
        email,
        phone_number,
        password_hash,
        status,
        email_verified_at,
        phone_verified_at
      FROM users
      WHERE normalized_email = ?
    `).get(normalizedEmail) || null;
  }

  getCredentialByPhone(phoneNumber) {
    const normalizedPhone = this.normalizePhoneNumber(phoneNumber);

    return this.db.prepare(`
      SELECT
        id,
        email,
        phone_number,
        password_hash,
        status,
        email_verified_at,
        phone_verified_at
      FROM users
      WHERE normalized_phone_number = ?
    `).get(normalizedPhone) || null;
  }

  updatePasswordHash(userId, passwordHash) {
    this.validatePasswordHash(passwordHash);

    const result = this.db.prepare(`
      UPDATE users
      SET password_hash = ?, updated_at = ?
      WHERE id = ?
    `).run(passwordHash, Date.now(), userId);

    if (Number(result.changes) !== 1) {
      throw new UserStoreError(
        "User account was not found.",
        "USER_NOT_FOUND"
      );
    }

    return this.getUserById(userId);
  }

  updateStatus(userId, status) {
    if (!["active", "disabled"].includes(status)) {
      throw new UserStoreError(
        "Status must be active or disabled.",
        "INVALID_STATUS"
      );
    }

    const result = this.db.prepare(`
      UPDATE users
      SET status = ?, updated_at = ?
      WHERE id = ?
    `).run(status, Date.now(), userId);

    if (Number(result.changes) !== 1) {
      throw new UserStoreError(
        "User account was not found.",
        "USER_NOT_FOUND"
      );
    }

    return this.getUserById(userId);
  }

  verifyEmail(userId) {
    if (
      typeof userId !== "string" ||
      !userId.trim() ||
      userId.length > 256
    ) {
      throw new UserStoreError(
        "A valid user ID is required.",
        "INVALID_USER_ID"
      );
    }

    const now = Date.now();

    const result = this.db.prepare(`
      UPDATE users
      SET email_verified_at = ?, updated_at = ?
      WHERE id = ?
        AND status = 'active'
        AND normalized_email IS NOT NULL
        AND email_verified_at IS NULL
    `).run(now, now, userId);

    if (Number(result.changes) === 1) {
      return this.getUserById(userId);
    }

    const existing = this.getUserById(userId);

    if (!existing) {
      throw new UserStoreError(
        "User account was not found.",
        "USER_NOT_FOUND"
      );
    }

    if (existing.status !== "active") {
      throw new UserStoreError(
        "Only active accounts can verify an email address.",
        "USER_NOT_ACTIVE"
      );
    }

    if (existing.emailVerified) {
      return existing;
    }

    throw new UserStoreError(
      "Email verification could not be completed.",
      "EMAIL_VERIFICATION_FAILED"
    );
  }

  verifyPhoneNumber(userId) {
    if (
      typeof userId !== "string" ||
      !userId.trim() ||
      userId.length > 256
    ) {
      throw new UserStoreError(
        "A valid user ID is required.",
        "INVALID_USER_ID"
      );
    }

    const now = Date.now();

    const result = this.db.prepare(`
      UPDATE users
      SET phone_verified_at = ?, updated_at = ?
      WHERE id = ?
        AND status = 'active'
        AND normalized_phone_number IS NOT NULL
        AND phone_verified_at IS NULL
    `).run(now, now, userId);

    if (Number(result.changes) === 1) {
      return this.getUserById(userId);
    }

    const existing = this.getUserById(userId);

    if (!existing) {
      throw new UserStoreError(
        "User account was not found.",
        "USER_NOT_FOUND"
      );
    }

    if (existing.status !== "active" || !existing.phoneNumber) {
      throw new UserStoreError(
        "An active account with a phone number is required.",
        "PHONE_VERIFICATION_FAILED"
      );
    }

    if (existing.phoneVerified) {
      return existing;
    }

    throw new UserStoreError(
      "Phone verification could not be completed.",
      "PHONE_VERIFICATION_FAILED"
    );
  }

  deleteUser(userId) {
    const result = this.db.prepare(`
      DELETE FROM users
      WHERE id = ?
    `).run(userId);

    return Number(result.changes) === 1;
  }

  checkConnection() {
    const result = this.db.prepare(
      "SELECT 1 AS connected"
    ).get();

    return result?.connected === 1;
  }

  close() {
    this.db.close();
  }
}
