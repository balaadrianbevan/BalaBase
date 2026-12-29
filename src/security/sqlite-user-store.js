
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
import { SQLiteCommittedWriteWatermark } from "../storage/sqlite-committed-write-watermark.js";
import { runSQLiteCommittedWrite } from "../storage/sqlite-committed-write-operation.js";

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
    this.watermark = new SQLiteCommittedWriteWatermark(this.db);

    if (this.databasePath !== ":memory:") {
      try {
        chmodSync(this.databasePath, 0o600);
      } catch {
        // File permission support depends on the operating system.
      }
    }
  }

  initialize() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        normalized_email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active', 'disabled')),
        email_verified_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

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
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
      throw new UserStoreError(
        "A valid email address is required.",
        "INVALID_EMAIL"
      );
    }

    return normalized;
  }

  validatePasswordHash(passwordHash) {
    if (
      typeof passwordHash !== "string" ||
      !/^balabase-scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(passwordHash)
    ) {
      throw new UserStoreError(
        "A valid BalaBase password hash is required.",
        "INVALID_PASSWORD_HASH"
      );
    }
  }

  publicUser(row) {
    if (!row) return null;

    return {
      id: row.id,
      email: row.email,
      status: row.status,
      emailVerified: row.email_verified_at !== null,
      emailVerifiedAt: row.email_verified_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  createUser({ email, passwordHash } = {}) {
    const normalizedEmail = this.normalizeEmail(email);
    this.validatePasswordHash(passwordHash);

    const now = Date.now();
    const id = randomUUID();

    try {
      runSQLiteCommittedWrite(this.db, this.watermark, () => {
        this.db.prepare(`
          INSERT INTO users (
            id, email, normalized_email, password_hash,
            status, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, 'active', ?, ?)
        `).run(id, email.trim(), normalizedEmail, passwordHash, now, now);
      });
    } catch (error) {
      if (
        String(error.message).includes("UNIQUE constraint failed")
      ) {
        throw new UserStoreError(
          "An account with this email already exists.",
          "EMAIL_ALREADY_EXISTS"
        );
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
        status,
        email_verified_at,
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
        status,
        email_verified_at,
        created_at,
        updated_at
      FROM users
      WHERE normalized_email = ?
    `).get(normalizedEmail);

    return this.publicUser(row);
  }

  getCredentialByEmail(email) {
    const normalizedEmail = this.normalizeEmail(email);

    return this.db.prepare(`
      SELECT
        id,
        email,
        password_hash,
        status
      FROM users
      WHERE normalized_email = ?
    `).get(normalizedEmail) || null;
  }

  updatePasswordHash(userId, passwordHash) {
    this.validatePasswordHash(passwordHash);

    const result = runSQLiteCommittedWrite(this.db, this.watermark, () => {
      const mutation = this.db.prepare(`
        UPDATE users
        SET password_hash = ?, updated_at = ?
        WHERE id = ?
      `).run(passwordHash, Date.now(), userId);
      return { changed: Number(mutation.changes) > 0, value: mutation };
    });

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

    const result = runSQLiteCommittedWrite(this.db, this.watermark, () => {
      const mutation = this.db.prepare(`
        UPDATE users
        SET status = ?, updated_at = ?
        WHERE id = ?
      `).run(status, Date.now(), userId);
      return { changed: Number(mutation.changes) > 0, value: mutation };
    });

    if (Number(result.changes) !== 1) {
      throw new UserStoreError(
        "User account was not found.",
        "USER_NOT_FOUND"
      );
    }

    return this.getUserById(userId);
  }

  verifyEmail(userId) {
    const now = Date.now();

    const result = runSQLiteCommittedWrite(this.db, this.watermark, () => {
      const mutation = this.db.prepare(`
        UPDATE users
        SET email_verified_at = ?, updated_at = ?
        WHERE id = ?
      `).run(now, now, userId);
      return { changed: Number(mutation.changes) > 0, value: mutation };
    });

    if (Number(result.changes) !== 1) {
      throw new UserStoreError(
        "User account was not found.",
        "USER_NOT_FOUND"
      );
    }

    return this.getUserById(userId);
  }

  deleteUser(userId) {
    const result = runSQLiteCommittedWrite(this.db, this.watermark, () => {
      const mutation = this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
      return { changed: Number(mutation.changes) > 0, value: mutation };
    });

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
