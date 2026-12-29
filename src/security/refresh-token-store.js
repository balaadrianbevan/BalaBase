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
        used_at TEXT,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_refresh_family ON refresh_tokens(family_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_expiry ON refresh_tokens(expires_at);
    `);
    try { chmodSync(absolutePath, 0o600); } catch {}
  }

  create({ tokenHash, familyId, userId, createdAt, expiresAt }) {
    validateHash(tokenHash);
    validateUserId(userId);
    if (typeof familyId !== "string" || !familyId.trim()) throw new TypeError("A token family ID is required.");
    if (!Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.parse(createdAt)) {
      throw new TypeError("Valid token timestamps are required.");
    }
    this.db.prepare(`
      INSERT INTO refresh_tokens
        (token_hash, family_id, user_id, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(tokenHash, familyId, userId, new Date(createdAt).toISOString(), new Date(expiresAt).toISOString());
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
        "SELECT family_id, user_id, expires_at, used_at, revoked_at FROM refresh_tokens WHERE token_hash = ?"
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
          (token_hash, family_id, user_id, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(nextHash, current.family_id, current.user_id, new Date(nowMs).toISOString(), new Date(expiryMs).toISOString());
      this.db.exec("COMMIT");
      return { status: "rotated", userId: current.user_id, familyId: current.family_id };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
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
