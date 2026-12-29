/*
 * BALABASE EMAIL VERIFICATION STORE
 * Durable, single-use verification challenge persistence.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

export class EmailVerificationStoreError extends Error {
  constructor(message, code = "EMAIL_VERIFICATION_STORE_ERROR") {
    super(message); this.name = "EmailVerificationStoreError"; this.code = code;
  }
}

function validRecord(record) {
  return Boolean(record && typeof record.tokenHash === "string" && /^[a-f0-9]{64}$/.test(record.tokenHash) && typeof record.userId === "string" && record.userId.trim() && record.userId.length <= 256 && Number.isSafeInteger(record.createdAt) && Number.isSafeInteger(record.expiresAt) && record.expiresAt > record.createdAt);
}

export class SQLiteEmailVerificationStore {
  constructor(databasePath = "./data/balabase-email-verification.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) throw new EmailVerificationStoreError("A valid database path is required.", "INVALID_DATABASE_PATH");
    const absolutePath = databasePath === ":memory:" ? databasePath : path.resolve(databasePath);
    if (absolutePath !== ":memory:") mkdirSync(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(absolutePath);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS email_verification_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_email_verification_user ON email_verification_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_email_verification_expiry ON email_verification_tokens(expires_at);
    `);
    if (absolutePath !== ":memory:") { try { chmodSync(absolutePath, 0o600); } catch { /* platform-dependent */ } }
    this.insertStatement = this.db.prepare("INSERT INTO email_verification_tokens(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)");
    this.findStatement = this.db.prepare("SELECT user_id,created_at,expires_at FROM email_verification_tokens WHERE token_hash = ?");
    this.deleteTokenStatement = this.db.prepare("DELETE FROM email_verification_tokens WHERE token_hash = ?");
    this.deleteUserStatement = this.db.prepare("DELETE FROM email_verification_tokens WHERE user_id = ?");
  }
  create(record) {
    if (!validRecord(record)) throw new EmailVerificationStoreError("Invalid verification challenge.", "INVALID_VERIFICATION_RECORD");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.deleteUserStatement.run(record.userId);
      this.insertStatement.run(record.tokenHash, record.userId, record.createdAt, record.expiresAt);
      this.db.exec("COMMIT");
      return { success: true };
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch { /* preserve original error */ } throw error; }
  }
  consume(tokenHash, currentTime = Date.now()) {
    if (typeof tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(tokenHash) || !Number.isSafeInteger(currentTime)) throw new EmailVerificationStoreError("Invalid verification lookup.", "INVALID_TOKEN_LOOKUP");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.findStatement.get(tokenHash);
      if (!row) { this.db.exec("COMMIT"); return null; }
      this.deleteTokenStatement.run(tokenHash);
      this.db.exec("COMMIT");
      if (row.expires_at <= currentTime) return null;
      return { userId: row.user_id, createdAt: row.created_at, expiresAt: row.expires_at };
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch { /* preserve original error */ } throw error; }
  }
  deleteAllForUser(userId) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 256) throw new EmailVerificationStoreError("A valid user ID is required.", "INVALID_USER_ID");
    const result = this.deleteUserStatement.run(userId);
    return { deleted: Number(result.changes) };
  }
  checkConnection() { return this.db.prepare("SELECT 1 AS connected").get()?.connected === 1; }
  close() { this.db.close(); }
}
