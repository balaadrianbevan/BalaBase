/*
 * BALABASE SQLITE MFA STORE
 * Persists encrypted TOTP credentials and one-time recovery-code hashes.
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

function validateUserId(userId) {
  if (typeof userId !== "string" || !userId.trim() || userId.length > 256) {
    throw new TypeError("A valid user ID is required.");
  }
}

function validateHash(hash) {
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/i.test(hash)) {
    throw new TypeError("A valid recovery-code hash is required.");
  }
}

export class SQLiteMfaStore {
  constructor(databasePath = "./data/balabase-mfa.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new TypeError("A database path is required.");
    }
    const absolutePath = path.resolve(databasePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(absolutePath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mfa_credentials (
        user_id TEXT PRIMARY KEY,
        encrypted_secret TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        last_totp_counter INTEGER,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
        user_id TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, code_hash),
        FOREIGN KEY (user_id) REFERENCES mfa_credentials(user_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_mfa_recovery_user
        ON mfa_recovery_codes(user_id);
    `);
    this.db.exec("PRAGMA foreign_keys = ON;");
    try { chmodSync(absolutePath, 0o600); } catch {}
    this.getStatement = this.db.prepare(
      "SELECT user_id, encrypted_secret, enabled, last_totp_counter FROM mfa_credentials WHERE user_id = ?"
    );
    this.deleteRecoveryStatement = this.db.prepare(
      "DELETE FROM mfa_recovery_codes WHERE user_id = ?"
    );
  }

  get(userId) {
    validateUserId(userId);
    const row = this.getStatement.get(userId);
    if (!row) return null;
    let encryptedSecret;
    try { encryptedSecret = JSON.parse(row.encrypted_secret); }
    catch { throw new Error("Stored MFA credential is corrupt."); }
    return {
      userId: row.user_id,
      encryptedSecret,
      enabled: row.enabled === 1,
      lastTotpCounter: row.last_totp_counter
    };
  }

  savePending(userId, encryptedSecret) {
    validateUserId(userId);
    if (!encryptedSecret || encryptedSecret.algorithm !== "aes-256-gcm") {
      throw new TypeError("An encrypted MFA secret is required.");
    }
    this.db.prepare(`
      INSERT INTO mfa_credentials
        (user_id, encrypted_secret, enabled, last_totp_counter, updated_at)
      VALUES (?, ?, 0, NULL, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        encrypted_secret = excluded.encrypted_secret,
        enabled = 0,
        last_totp_counter = NULL,
        updated_at = excluded.updated_at
    `).run(userId, JSON.stringify(encryptedSecret), new Date().toISOString());
    this.deleteRecoveryStatement.run(userId);
    return true;
  }

  activate(userId, recoveryCodeHashes, initialTotpCounter = null) {
    validateUserId(userId);
    if (!Array.isArray(recoveryCodeHashes) || recoveryCodeHashes.length < 1) {
      throw new TypeError("Recovery-code hashes are required.");
    }
    for (const hash of recoveryCodeHashes) validateHash(hash);
    if (initialTotpCounter !== null && (!Number.isSafeInteger(initialTotpCounter) || initialTotpCounter < 0)) {
      throw new TypeError("Invalid initial TOTP counter.");
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db.prepare(
        "UPDATE mfa_credentials SET enabled = 1, last_totp_counter = ?, updated_at = ? WHERE user_id = ? AND enabled = 0 AND (last_totp_counter IS NULL OR last_totp_counter < ?)"
      ).run(initialTotpCounter, new Date().toISOString(), userId, initialTotpCounter ?? Number.MAX_SAFE_INTEGER);
      if (result.changes !== 1) throw new Error("Pending MFA enrollment was not found.");
      this.deleteRecoveryStatement.run(userId);
      const insert = this.db.prepare(
        "INSERT INTO mfa_recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)"
      );
      const now = new Date().toISOString();
      for (const hash of recoveryCodeHashes) insert.run(userId, hash, now);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  consumeTotpCounter(userId, counter) {
    validateUserId(userId);
    if (!Number.isSafeInteger(counter) || counter < 0) return false;
    const result = this.db.prepare(`
      UPDATE mfa_credentials
      SET last_totp_counter = ?, updated_at = ?
      WHERE user_id = ? AND enabled = 1
        AND (last_totp_counter IS NULL OR last_totp_counter < ?)
    `).run(counter, new Date().toISOString(), userId, counter);
    return result.changes === 1;
  }

  consumeRecoveryCode(userId, codeHash) {
    validateUserId(userId);
    validateHash(codeHash);
    const result = this.db.prepare(`
      DELETE FROM mfa_recovery_codes
      WHERE user_id = ? AND code_hash = ?
        AND EXISTS (
          SELECT 1 FROM mfa_credentials
          WHERE user_id = ? AND enabled = 1
        )
    `).run(userId, codeHash, userId);
    return result.changes === 1;
  }

  disable(userId) {
    validateUserId(userId);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM mfa_recovery_codes WHERE user_id = ?").run(userId);
      this.db.prepare("DELETE FROM mfa_credentials WHERE user_id = ?").run(userId);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  checkConnection() {
    return this.db.prepare("SELECT 1 AS connected").get()?.connected === 1;
  }

  close() { this.db.close(); }
}
