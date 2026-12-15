
/*
 * BALABASE SQLITE PASSWORD RESET STORE
 * Module: Persistent Password Reset Storage
 * Version: 1.0.1
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import {
  mkdirSync,
  chmodSync
} from "node:fs";
import path from "node:path";

export class PasswordResetStoreError extends Error {
  constructor(message, code = "PASSWORD_RESET_STORE_ERROR") {
    super(message);
    this.name = "PasswordResetStoreError";
    this.code = code;
  }
}

export class SQLitePasswordResetStore {
  constructor(
    databasePath = "./data/balabase-password-resets.sqlite"
  ) {
    if (
      typeof databasePath !== "string" ||
      !databasePath.trim()
    ) {
      throw new PasswordResetStoreError(
        "A valid database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    const directory = path.dirname(databasePath);

    mkdirSync(directory, {
      recursive: true,
      mode: 0o700
    });

    this.db = new DatabaseSync(databasePath);

    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_password_reset_user
      ON password_reset_tokens(user_id);

      CREATE INDEX IF NOT EXISTS
        idx_password_reset_expiry
      ON password_reset_tokens(expires_at);
    `);

    try {
      chmodSync(databasePath, 0o600);
    } catch {
      // Permission changes may not be supported
      // on every operating system.
    }

    this.insertStatement = this.db.prepare(`
      INSERT INTO password_reset_tokens (
        token_hash,
        user_id,
        created_at,
        expires_at
      )
      VALUES (?, ?, ?, ?)
    `);

    // Include token_hash so tests and internal
    // storage operations can verify hashed storage.
    this.findStatement = this.db.prepare(`
      SELECT token_hash, user_id, expires_at
      FROM password_reset_tokens
      WHERE token_hash = ?
    `);

    this.deleteTokenStatement = this.db.prepare(`
      DELETE FROM password_reset_tokens
      WHERE token_hash = ?
    `);

    this.deleteUserStatement = this.db.prepare(`
      DELETE FROM password_reset_tokens
      WHERE user_id = ?
    `);
  }

  create(resetToken) {
    if (
      !resetToken ||
      typeof resetToken.tokenHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(resetToken.tokenHash) ||
      typeof resetToken.userId !== "string" ||
      !resetToken.userId.trim() ||
      !Number.isSafeInteger(resetToken.createdAt) ||
      !Number.isSafeInteger(resetToken.expiresAt) ||
      resetToken.expiresAt <= resetToken.createdAt
    ) {
      throw new PasswordResetStoreError(
        "Invalid password reset record.",
        "INVALID_RESET_RECORD"
      );
    }

    this.insertStatement.run(
      resetToken.tokenHash,
      resetToken.userId,
      resetToken.createdAt,
      resetToken.expiresAt
    );

    return {
      success: true
    };
  }

  consume(tokenHash, currentTime = Date.now()) {
    if (
      typeof tokenHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(tokenHash) ||
      !Number.isSafeInteger(currentTime)
    ) {
      throw new PasswordResetStoreError(
        "Invalid reset-token lookup.",
        "INVALID_TOKEN_LOOKUP"
      );
    }

    this.db.exec("BEGIN IMMEDIATE");

    try {
      const record = this.findStatement.get(tokenHash);

      if (!record) {
        this.db.exec("COMMIT");
        return null;
      }

      // Remove the token before returning its owner.
      // This makes successful consumption one-time.
      this.deleteTokenStatement.run(tokenHash);

      this.db.exec("COMMIT");

      if (record.expires_at <= currentTime) {
        return null;
      }

      return {
        userId: record.user_id
      };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  deleteAllForUser(userId) {
    if (
      typeof userId !== "string" ||
      !userId.trim()
    ) {
      throw new PasswordResetStoreError(
        "A valid user ID is required.",
        "INVALID_USER_ID"
      );
    }

    this.deleteUserStatement.run(userId);

    return {
      success: true
    };
  }

  deleteExpired(currentTime = Date.now()) {
    if (!Number.isSafeInteger(currentTime)) {
      throw new PasswordResetStoreError(
        "Invalid cleanup time.",
        "INVALID_CLEANUP_TIME"
      );
    }

    const result = this.db.prepare(`
      DELETE FROM password_reset_tokens
      WHERE expires_at <= ?
    `).run(currentTime);

    return {
      deleted: Number(result.changes)
    };
  }

  checkConnection() {
    const result = this.db.prepare(`
      SELECT 1 AS connected
    `).get();

    return result.connected === 1;
  }

  close() {
    this.db.close();
  }
}
