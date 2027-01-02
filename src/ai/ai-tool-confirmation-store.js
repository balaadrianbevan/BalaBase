/*
 * BALABASE PERSISTENT AI TOOL CONFIRMATION STORE
 * Issues short-lived, single-use confirmations bound to an exact action.
 * Only SHA-256 token digests are persisted; raw tokens are returned once.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";

const TOOL_NAME = /^[a-z][a-z0-9._-]{0,79}$/;
const USER_ID = /^[A-Za-z0-9_:@.-]{1,256}$/;
const SCOPE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const DEFAULT_TTL_MS = 120000;
const MAX_TTL_MS = 300000;

export class AiToolConfirmationStoreError extends Error {
  constructor(message, code = "AI_TOOL_CONFIRMATION_STORE_ERROR") {
    super(message);
    this.name = "AiToolConfirmationStoreError";
    this.code = code;
  }
}

function validateBinding({ userId, scopeType, scopeId, tool, inputHash } = {}) {
  if (typeof userId !== "string" || !USER_ID.test(userId)) {
    throw new AiToolConfirmationStoreError("Invalid confirmation user.", "INVALID_CONFIRMATION_BINDING");
  }
  if (!["account", "project"].includes(scopeType) ||
      typeof scopeId !== "string" || !SCOPE_ID.test(scopeId)) {
    throw new AiToolConfirmationStoreError("Invalid confirmation scope.", "INVALID_CONFIRMATION_BINDING");
  }
  if (typeof tool !== "string" || !TOOL_NAME.test(tool) ||
      typeof inputHash !== "string" || !HASH.test(inputHash)) {
    throw new AiToolConfirmationStoreError("Invalid confirmation action binding.", "INVALID_CONFIRMATION_BINDING");
  }
}

function digest(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export class SQLiteAiToolConfirmationStore {
  constructor(databasePath = "./data/balabase-ai-tool-confirmations.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new AiToolConfirmationStoreError("A confirmation database path is required.", "INVALID_DATABASE_PATH");
    }
    const absolutePath = path.resolve(databasePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(absolutePath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_tool_confirmations (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        scope_type TEXT NOT NULL CHECK(scope_type IN ('account', 'project')),
        scope_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_ai_tool_confirmations_expiry
        ON ai_tool_confirmations(expires_at);
    `);
    try { chmodSync(absolutePath, 0o600); } catch {}
  }

  issue({ userId, scopeType, scopeId, tool, inputHash, ttlMs = DEFAULT_TTL_MS, now = Date.now() } = {}) {
    validateBinding({ userId, scopeType, scopeId, tool, inputHash });
    if (!Number.isSafeInteger(now) || now < 0 ||
        !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > MAX_TTL_MS ||
        !Number.isSafeInteger(now + ttlMs)) {
      throw new AiToolConfirmationStoreError("Invalid confirmation lifetime.", "INVALID_CONFIRMATION_LIFETIME");
    }
    const token = randomBytes(32).toString("base64url");
    const tokenHash = digest(token);
    const expiresAt = now + ttlMs;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM ai_tool_confirmations WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND consumed_at < ?)").run(now, now - 86400000);
      this.db.prepare(`
        INSERT INTO ai_tool_confirmations
          (token_hash, user_id, scope_type, scope_id, tool_name, input_hash, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(tokenHash, userId, scopeType, scopeId, tool, inputHash, now, expiresAt);
      this.db.exec("COMMIT");
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw new AiToolConfirmationStoreError("Confirmation could not be persisted.", "CONFIRMATION_STORE_UNAVAILABLE");
    }
    return Object.freeze({ token, expiresAt });
  }

  consume({ token, userId, scopeType, scopeId, tool, inputHash, now = Date.now() } = {}) {
    validateBinding({ userId, scopeType, scopeId, tool, inputHash });
    if (typeof token !== "string" || !TOKEN.test(token) || !Number.isSafeInteger(now) || now < 0) {
      return false;
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db.prepare(`
        UPDATE ai_tool_confirmations
        SET consumed_at = ?
        WHERE token_hash = ? AND user_id = ? AND scope_type = ? AND scope_id = ?
          AND tool_name = ? AND input_hash = ? AND expires_at > ? AND consumed_at IS NULL
      `).run(now, digest(token), userId, scopeType, scopeId, tool, inputHash, now);
      this.db.exec("COMMIT");
      return result.changes === 1;
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw new AiToolConfirmationStoreError("Confirmation could not be verified.", "CONFIRMATION_STORE_UNAVAILABLE");
    }
  }

  cleanupExpired(now = Date.now()) {
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new AiToolConfirmationStoreError("Invalid cleanup timestamp.", "INVALID_CONFIRMATION_LIFETIME");
    }
    return this.db.prepare("DELETE FROM ai_tool_confirmations WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND consumed_at < ?)").run(now, now - 86400000).changes;
  }

  checkConnection() {
    try { this.db.prepare("SELECT 1").get(); return true; }
    catch { return false; }
  }

  close() { this.db.close(); }
}
