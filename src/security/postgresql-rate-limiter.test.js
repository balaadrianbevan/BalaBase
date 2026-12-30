import assert from "node:assert/strict";
import { test } from "node:test";
import { PostgreSQLBalaBaseRateLimiter } from "./postgresql-rate-limiter.js";

function createPool() {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("RETURNING request_count, reset_at")) return { rows: [{ request_count: "2", reset_at: "61000" }], rowCount: 1 };
      if (sql.startsWith("DELETE")) return { rowCount: 3, rows: [] };
      return { rows: [{ connected: 1 }], rowCount: 0 };
    }
  };
}

test("initializes a shared table and uses an atomic capped UPSERT", async () => {
  const pool = createPool();
  const limiter = new PostgreSQLBalaBaseRateLimiter({ pool, clock: () => 1000 });
  const result = await limiter.consume("login:192.0.2.1", { windowMs: 60_000, maxRequests: 2 });
  assert.equal(result.allowed, true);
  assert.equal(result.remaining, 0);
  assert.equal(result.resetAt, 61_000);
  assert.equal(pool.calls.length, 2);
  assert.match(pool.calls[0].sql, /CREATE TABLE IF NOT EXISTS balabase_auth_rate_limits/);
  assert.match(pool.calls[1].sql, /ON CONFLICT \(key_hash\) DO UPDATE/);
  assert.match(pool.calls[1].sql, /LEAST\(/);
  assert.equal(pool.calls[1].values[2], 1000);
  assert.equal(pool.calls[1].values[3], 3);
});

test("hashes client keys before sending them to PostgreSQL", async () => {
  const pool = createPool();
  const limiter = new PostgreSQLBalaBaseRateLimiter({ pool });
  await limiter.consume("login:198.51.100.2");
  assert.match(pool.calls[1].values[0], /^[a-f0-9]{64}$/);
  assert.notEqual(pool.calls[1].values[0], "login:198.51.100.2");
});

test("prunes expired counters and checks database health", async () => {
  const pool = createPool();
  const limiter = new PostgreSQLBalaBaseRateLimiter({ pool, clock: () => 5000 });
  assert.equal(await limiter.pruneExpired(), 3);
  assert.equal(await limiter.checkConnection(), true);
});

test("rejects unsafe table names and invalid policy values", async () => {
  const pool = createPool();
  assert.throws(() => new PostgreSQLBalaBaseRateLimiter({ pool, tableName: "limits; DROP TABLE users" }), TypeError);
  const limiter = new PostgreSQLBalaBaseRateLimiter({ pool });
  await assert.rejects(limiter.consume("valid-key", { maxRequests: 0 }), TypeError);
});

test("does not close the host-owned connection pool", async () => {
  const pool = createPool();
  let closed = false;
  pool.end = async () => { closed = true; };
  const limiter = new PostgreSQLBalaBaseRateLimiter({ pool });
  assert.equal(await limiter.close(), true);
  assert.equal(closed, false);
});
