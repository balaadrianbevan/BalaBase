import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAuthenticationRateLimiter, selectAuthenticationRateLimitPool } from "./authentication-rate-limiter-runtime.js";

test("runtime defaults to persistent SQLite when no host PostgreSQL pool is supplied", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-rate-runtime-"));
  const runtime = await createAuthenticationRateLimiter({
    sqliteDatabasePath: path.join(directory, "limits.sqlite")
  });
  try {
    assert.equal(runtime.provider, "sqlite");
    assert.equal(await runtime.limiter.checkConnection(), true);
  } finally {
    await runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("runtime initializes PostgreSQL before exposing the limiter", async () => {
  const statements = [];
  let ended = false;
  const pool = {
    async query(sql) {
      statements.push(sql);
      return { rows: [{ connected: 1 }], rowCount: 1 };
    },
    async end() { ended = true; }
  };
  const runtime = await createAuthenticationRateLimiter({
    postgresPool: pool,
    closePostgresPool: true
  });
  assert.equal(runtime.provider, "postgresql");
  assert.equal(statements.length, 2);
  assert.match(statements[0], /CREATE TABLE IF NOT EXISTS balabase_auth_rate_limits/);
  assert.equal(statements[1], "SELECT 1");
  await runtime.close();
  assert.equal(ended, true);
});

test("runtime fails startup and closes its owned pool when PostgreSQL initialization fails", async () => {
  let ended = false;
  const pool = {
    async query() { throw new Error("database unavailable"); },
    async end() { ended = true; }
  };
  await assert.rejects(
    () => createAuthenticationRateLimiter({
      postgresPool: pool,
      closePostgresPool: true
    }),
    /database unavailable/
  );
  assert.equal(ended, true);
});

test("runtime rejects a malformed PostgreSQL pool", async () => {
  await assert.rejects(
    () => createAuthenticationRateLimiter({ postgresPool: {} }),
    /PostgreSQL query pool is required/
  );
});

test("prefers a dedicated rate-limit pool, then shares the authentication pool", () => {
  const dedicatedPool = { name: "dedicated" };
  const authenticationPool = { name: "authentication" };
  assert.equal(selectAuthenticationRateLimitPool({ dedicatedPool, authenticationPool }), dedicatedPool);
  assert.equal(selectAuthenticationRateLimitPool({ authenticationPool }), authenticationPool);
  assert.equal(selectAuthenticationRateLimitPool(), null);
});
