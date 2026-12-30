/*
 * BALABASE SQLITE REFRESH TOKEN STORE
 * Hash-only refresh token persistence with atomic rotation and family revocation.
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

function validateHash(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new TypeError("A SHA-256 token hash is required.");
  }
}
function validateUserId(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 256) {
    throw new TypeError("A valid user ID is required.");
  }
}

export class SQLiteRefreshTokenStore {
  constructor(databasePath = "./data/balabase-refresh-tokens.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new TypeError("A database path is required.");
    }
    const absolutePath = path.resolve(databasePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(absolutePath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS refresh_tokens (
        token_hash TEXT PRIMARY KEY,
        family_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        session_id TEXT,
        used_at TEXT,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_refresh_family ON refresh_tokens(family_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_expiry ON refresh_tokens(expires_at);
    `);
    const columns = new Set(this.db.prepare("PRAGMA table_info(refresh_tokens)").all().map(column => column.name));
    if (!columns.has("session_id")) this.db.exec("ALTER TABLE refresh_tokens ADD COLUMN session_id TEXT");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_refresh_session ON refresh_tokens(user_id, session_id)");
    try { chmodSync(absolutePath, 0o600); } catch {}
  }

  create({ tokenHash, familyId, userId, createdAt, expiresAt, sessionId = null }) {
    validateHash(tokenHash);
    validateUserId(userId);
    if (typeof familyId !== "string" || !familyId.trim()) throw new TypeError("A token family ID is required.");
    if (!Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.parse(createdAt)) {
      throw new TypeError("Valid token timestamps are required.");
    }
    if (sessionId !== null && (typeof sessionId !== "string" || !sessionId.trim() || sessionId.length > 64)) {
      throw new TypeError("Invalid associated session ID.");
    }
    this.db.prepare(`
      INSERT INTO refresh_tokens
        (token_hash, family_id, user_id, created_at, expires_at, session_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(tokenHash, familyId, userId, new Date(createdAt).toISOString(), new Date(expiresAt).toISOString(), sessionId);
    return true;
  }

  rotate({ currentHash, nextHash, now, nextExpiresAt }) {
    validateHash(currentHash);
    validateHash(nextHash);
    const nowMs = Date.parse(now);
    const expiryMs = Date.parse(nextExpiresAt);
    if (!Number.isFinite(nowMs) || !Number.isFinite(expiryMs) || expiryMs <= nowMs) {
      throw new TypeError("Valid rotation timestamps are required.");
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.db.prepare(
        "SELECT family_id, user_id, session_id, expires_at, used_at, revoked_at FROM refresh_tokens WHERE token_hash = ?"
      ).get(currentHash);
      if (!current) {
        this.db.exec("COMMIT");
        return { status: "invalid" };
      }
      if (current.used_at) {
        this.db.prepare(
          "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family_id = ?"
        ).run(new Date(nowMs).toISOString(), current.family_id);
        this.db.exec("COMMIT");
        return { status: "replay", userId: current.user_id, familyId: current.family_id };
      }
      if (current.revoked_at) {
        this.db.exec("COMMIT");
        return { status: "revoked" };
      }
      if (Date.parse(current.expires_at) <= nowMs) {
        this.db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ?")
          .run(new Date(nowMs).toISOString(), currentHash);
        this.db.exec("COMMIT");
        return { status: "expired" };
      }
      this.db.prepare("UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL")
        .run(new Date(nowMs).toISOString(), currentHash);
      this.db.prepare(`
        INSERT INTO refresh_tokens
          (token_hash, family_id, user_id, created_at, expires_at, session_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(nextHash, current.family_id, current.user_id, new Date(nowMs).toISOString(), new Date(expiryMs).toISOString(), current.session_id);
      this.db.exec("COMMIT");
      return { status: "rotated", userId: current.user_id, familyId: current.family_id, sessionId: current.session_id };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  bindTokenToSession(tokenHash, userId, sessionId) {
    validateHash(tokenHash);
    validateUserId(userId);
    if (typeof sessionId !== "string" || !sessionId.trim() || sessionId.length > 64) {
      throw new TypeError("A valid session ID is required.");
    }
    const result = this.db.prepare(`
      UPDATE refresh_tokens SET session_id = ?
      WHERE token_hash = ? AND user_id = ? AND used_at IS NULL AND revoked_at IS NULL
    `).run(sessionId, tokenHash, userId);
    return result.changes === 1;
  }

  revokeToken(tokenHash, now = new Date().toISOString()) {
    validateHash(tokenHash);
    const timestamp = Date.parse(now);
    if (!Number.isFinite(timestamp)) throw new TypeError("A valid revocation time is required.");
    return this.db.prepare(
      "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE token_hash = ? AND revoked_at IS NULL"
    ).run(new Date(timestamp).toISOString(), tokenHash).changes > 0;
  }

  revokeFamily(familyId, now = new Date().toISOString()) {
    if (typeof familyId !== "string" || !familyId.trim()) throw new TypeError("A token family ID is required.");
    return this.db.prepare(
      "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family_id = ?"
    ).run(new Date(Date.parse(now)).toISOString(), familyId).changes;
  }

  revokeForSession(userId, sessionId, now = new Date().toISOString()) {
    validateUserId(userId);
    if (typeof sessionId !== "string" || !sessionId.trim() || sessionId.length > 64) {
      throw new TypeError("A valid session ID is required.");
    }
    const timestamp = Date.parse(now);
    if (!Number.isFinite(timestamp)) throw new TypeError("A valid revocation time is required.");
    // Legacy refresh rows predate session binding and have NULL session_id.
    // Revoke those user-level credentials as well, otherwise they could mint
    // a new access session after a device-specific revocation.
    return this.db.prepare(
      "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ? AND (session_id = ? OR session_id IS NULL)"
    ).run(new Date(timestamp).toISOString(), userId, sessionId).changes;
  }

  revokeAllForUser(userId, now = new Date().toISOString()) {
    validateUserId(userId);
    return this.db.prepare(
      "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?"
    ).run(new Date(Date.parse(now)).toISOString(), userId).changes;
  }

  checkConnection() {
    return this.db.prepare("SELECT 1 AS connected").get()?.connected === 1;
  }

  close() { this.db.close(); }
}
