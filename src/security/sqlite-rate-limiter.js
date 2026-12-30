/*
 * BALABASE SQLITE RATE LIMITER
 * Persistent, atomic fixed-window counters shared by processes using one SQLite file.
 */

import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

function hashKey(key) {
  if (typeof key !== "string" || !key.trim() || key.length > 512) {
    throw new TypeError("A valid rate-limit key is required.");
  }
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export class SQLiteBalaBaseRateLimiter {
  constructor({ databasePath = "./data/balabase-rate-limits.sqlite", maxKeys = 100_000, clock = () => Date.now() } = {}) {
    if (typeof databasePath !== "string" || !databasePath.trim()) throw new TypeError("A database path is required.");
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 1) throw new TypeError("maxKeys must be a positive integer.");
    if (typeof clock !== "function") throw new TypeError("A clock function is required.");
    const absolutePath = path.resolve(databasePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(absolutePath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rate_limit_windows (
        key_hash TEXT PRIMARY KEY,
        request_count INTEGER NOT NULL CHECK(request_count >= 0),
        reset_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rate_limit_reset ON rate_limit_windows(reset_at);
    `);
    try { chmodSync(absolutePath, 0o600); } catch {}
    this.maxKeys = maxKeys;
    this.clock = clock;
  }

  consume(key, options = {}) {
    const keyHash = hashKey(key);
    const windowMs = options.windowMs ?? 60_000;
    const maxRequests = options.maxRequests ?? 10;
    if (!Number.isSafeInteger(windowMs) || windowMs <= 0 ||
        !Number.isSafeInteger(maxRequests) || maxRequests <= 0) {
      throw new TypeError("Invalid rate-limit settings.");
    }
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("The rate-limit clock is invalid.");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM rate_limit_windows WHERE reset_at <= ?").run(now);
      let row = this.db.prepare("SELECT request_count AS count, reset_at AS resetAt FROM rate_limit_windows WHERE key_hash = ?").get(keyHash);
      if (!row) {
        const size = this.db.prepare("SELECT COUNT(*) AS count FROM rate_limit_windows").get().count;
        if (size >= this.maxKeys) {
          this.db.exec("COMMIT");
          return { allowed: false, remaining: 0, resetAt: now + windowMs, retryAfterMs: windowMs };
        }
        const resetAt = now + windowMs;
        this.db.prepare("INSERT INTO rate_limit_windows(key_hash, request_count, reset_at) VALUES (?, 1, ?)").run(keyHash, resetAt);
        this.db.exec("COMMIT");
        return { allowed: true, remaining: maxRequests - 1, resetAt, retryAfterMs: 0 };
      }
      if (row.count >= maxRequests) {
        this.db.exec("COMMIT");
        return { allowed: false, remaining: 0, resetAt: row.resetAt, retryAfterMs: Math.max(0, row.resetAt - now) };
      }
      this.db.prepare("UPDATE rate_limit_windows SET request_count = request_count + 1 WHERE key_hash = ?").run(keyHash);
      this.db.exec("COMMIT");
      return { allowed: true, remaining: maxRequests - row.count - 1, resetAt: row.resetAt, retryAfterMs: 0 };
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  reset(key) {
    return this.db.prepare("DELETE FROM rate_limit_windows WHERE key_hash = ?").run(hashKey(key)).changes > 0;
  }

  clear() {
    return this.db.prepare("DELETE FROM rate_limit_windows").run().changes;
  }

  get size() {
    return this.db.prepare("SELECT COUNT(*) AS count FROM rate_limit_windows").get().count;
  }

  checkConnection() {
    return this.db.prepare("SELECT 1 AS connected").get()?.connected === 1;
  }

  close() { this.db.close(); }
}
