/*
 * BALABASE POSTGRESQL RATE LIMITER
 * Atomic fixed-window counters shared by all application instances using
 * the same PostgreSQL database. The pool is injected by the host runtime.
 */

import { createHash } from "node:crypto";

function hashKey(key) {
  if (typeof key !== "string" || !key.trim() || key.length > 512) {
    throw new TypeError("A valid rate-limit key is required.");
  }
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export class PostgreSQLBalaBaseRateLimiter {
  constructor({ pool, clock = () => Date.now(), tableName = "balabase_auth_rate_limits" } = {}) {
    if (!pool || typeof pool.query !== "function") {
      throw new TypeError("A PostgreSQL-compatible query pool is required.");
    }
    if (typeof clock !== "function") throw new TypeError("A clock function is required.");
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(tableName)) throw new TypeError("Invalid rate-limit table name.");
    this.pool = pool;
    this.clock = clock;
    this.tableName = tableName;
    this.initialized = false;
    this.initialization = null;
  }

  async initialize() {
    if (this.initialized) return;
    if (!this.initialization) {
      this.initialization = this.pool.query(`
        CREATE TABLE IF NOT EXISTS ${this.tableName} (
          key_hash CHAR(64) PRIMARY KEY,
          request_count BIGINT NOT NULL CHECK (request_count >= 0),
          reset_at BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ${this.tableName}_reset_idx
          ON ${this.tableName}(reset_at);
      `).then(() => { this.initialized = true; }).catch(error => {
        this.initialization = null;
        throw error;
      });
    }
    await this.initialization;
  }

  async consume(key, options = {}) {
    await this.initialize();
    const keyHash = hashKey(key);
    const windowMs = options.windowMs ?? 60_000;
    const maxRequests = options.maxRequests ?? 10;
    if (!Number.isSafeInteger(windowMs) || windowMs <= 0 ||
        !Number.isSafeInteger(maxRequests) || maxRequests <= 0 || maxRequests >= Number.MAX_SAFE_INTEGER) {
      throw new TypeError("Invalid rate-limit settings.");
    }
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("The rate-limit clock is invalid.");
    const resetAt = now + windowMs;
    if (!Number.isSafeInteger(resetAt)) throw new TypeError("The rate-limit reset time is invalid.");

    // The unique-key UPSERT is one atomic PostgreSQL statement. Concurrent
    // application instances cannot both consume the same remaining slot.
    const result = await this.pool.query(`
      INSERT INTO ${this.tableName} (key_hash, request_count, reset_at)
      VALUES ($1, 1, $2)
      ON CONFLICT (key_hash) DO UPDATE SET
        request_count = CASE
          WHEN ${this.tableName}.reset_at <= $3 THEN 1
          ELSE LEAST(${this.tableName}.request_count + 1, $4)
        END,
        reset_at = CASE
          WHEN ${this.tableName}.reset_at <= $3 THEN $2
          ELSE ${this.tableName}.reset_at
        END
      RETURNING request_count, reset_at
    `, [keyHash, resetAt, now, maxRequests + 1]);
    const row = result.rows?.[0];
    if (!row) throw new Error("PostgreSQL rate limiter returned no counter row.");
    const count = Number(row.request_count);
    const windowResetAt = Number(row.reset_at);
    if (!Number.isSafeInteger(count) || !Number.isSafeInteger(windowResetAt)) {
      throw new Error("PostgreSQL rate limiter returned an invalid counter.");
    }
    const allowed = count <= maxRequests;
    return {
      allowed,
      remaining: Math.max(0, maxRequests - count),
      resetAt: windowResetAt,
      retryAfterMs: allowed ? 0 : Math.max(0, windowResetAt - now)
    };
  }

  async pruneExpired(now = this.clock()) {
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("The cleanup time is invalid.");
    await this.initialize();
    const result = await this.pool.query(
      `DELETE FROM ${this.tableName} WHERE reset_at <= $1`,
      [now]
    );
    return result.rowCount ?? 0;
  }

  async checkConnection() {
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  async close() {
    // The pool is host-owned and intentionally is not closed here.
    return true;
  }
}
