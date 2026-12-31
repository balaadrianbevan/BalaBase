// Prefer an explicitly configured dedicated pool, otherwise share the
// authentication PostgreSQL pool so rate-limit counters survive restarts and
// are atomic across service instances. Null preserves the local SQLite mode.
export function selectAuthenticationRateLimitPool({
  dedicatedPool = null,
  authenticationPool = null
} = {}) {
  return dedicatedPool || authenticationPool || null;
}

import { SQLiteBalaBaseRateLimiter } from "./sqlite-rate-limiter.js";
import { PostgreSQLBalaBaseRateLimiter } from "./postgresql-rate-limiter.js";

export async function createAuthenticationRateLimiter({
  postgresPool = null,
  sqliteDatabasePath = "./data/balabase-rate-limits.sqlite",
  closePostgresPool = false
} = {}) {
  if (postgresPool !== null) {
    if (typeof postgresPool.query !== "function") {
      throw new TypeError("A PostgreSQL query pool is required.");
    }
    const limiter = new PostgreSQLBalaBaseRateLimiter({ pool: postgresPool });
    // Fail startup rather than silently falling back to per-host SQLite.
    try {
      await limiter.initialize();
      if (!(await limiter.checkConnection())) {
        throw new Error("The configured PostgreSQL authentication rate-limit database is unavailable.");
      }
    } catch (error) {
      if (closePostgresPool && typeof postgresPool.end === "function") {
        try { await postgresPool.end(); } catch {}
      }
      throw error;
    }
    return Object.freeze({
      provider: "postgresql",
      limiter,
      async close() {
        await limiter.close();
        if (closePostgresPool && typeof postgresPool.end === "function") {
          await postgresPool.end();
        }
      }
    });
  }

  const limiter = new SQLiteBalaBaseRateLimiter({
    databasePath: sqliteDatabasePath
  });
  if (!(await limiter.checkConnection())) {
    await limiter.close();
    throw new Error("The SQLite authentication rate-limit database is unavailable.");
  }
  return Object.freeze({
    provider: "sqlite",
    limiter,
    async close() {
      await limiter.close();
    }
  });
}
