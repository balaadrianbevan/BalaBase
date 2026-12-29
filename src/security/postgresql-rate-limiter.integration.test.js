import assert from "node:assert/strict";
import { test } from "node:test";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { PostgreSQLBalaBaseRateLimiter } from "./postgresql-rate-limiter.js";

const execFileAsync = promisify(execFile);
const connectionString = process.env.BALABASE_TEST_POSTGRES_URL;
const enabled = process.env.BALABASE_RUN_POSTGRES_INTEGRATION === "true" && Boolean(connectionString);
const tableName = "balabase_auth_rate_limits_ci";

function sqlLiteral(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new TypeError("Unsafe SQL numeric parameter.");
    return String(value);
  }
  if (typeof value !== "string") throw new TypeError("Unsupported SQL parameter.");
  return "'" + value.replaceAll("'", "''") + "'";
}

function createPsqlPool(url) {
  return {
    async query(statement, values = []) {
      const sql = statement.replace(/\$(\d+)/g, (_match, index) => {
        const value = values[Number(index) - 1];
        if (value === undefined) throw new Error("Missing PostgreSQL query parameter.");
        return sqlLiteral(value);
      });
      const { stdout } = await execFileAsync("psql", [
        url, "-X", "-q", "-A", "-t", "-F", "|",
        "-v", "ON_ERROR_STOP=1", "-c", sql
      ], { maxBuffer: 1024 * 1024 });
      const output = stdout.trim();
      if (statement.includes("RETURNING request_count, reset_at")) {
        const line = output.split(/\r?\n/).at(-1);
        const [request_count, reset_at] = line.split("|");
        return { rows: [{ request_count, reset_at }], rowCount: 1 };
      }
      if (statement.startsWith("DELETE")) {
        const match = output.match(/DELETE\s+(\d+)/);
        return { rows: [], rowCount: match ? Number(match[1]) : 0 };
      }
      return { rows: output ? output.split(/\r?\n/).map(value => ({ value })) : [], rowCount: 0 };
    }
  };
}

test("PostgreSQL rate limiting is atomic across independent adapter instances", {
  skip: !enabled && "Dedicated PostgreSQL integration service is not configured."
}, async () => {
  const pool = createPsqlPool(connectionString);
  let now = 1_000;
  const first = new PostgreSQLBalaBaseRateLimiter({
    pool, tableName, clock: () => now
  });
  const second = new PostgreSQLBalaBaseRateLimiter({
    pool, tableName, clock: () => now
  });

  try {
    await first.initialize();
    await pool.query(`TRUNCATE TABLE ${tableName}`);
    const attempts = Array.from({ length: 32 }, (_, index) =>
      (index % 2 ? first : second).consume("integration-login:203.0.113.7", {
        windowMs: 60_000,
        maxRequests: 5
      })
    );
    const results = await Promise.all(attempts);
    assert.equal(results.filter(result => result.allowed).length, 5);
    assert.equal(results.filter(result => !result.allowed).length, 27);
    assert.ok(results.every(result => result.resetAt === 61_000));

    // Expired windows must reset atomically rather than carrying the old count.
    now = 61_000;
    const afterExpiry = await second.consume("integration-login:203.0.113.7", {
      windowMs: 60_000,
      maxRequests: 5
    });
    assert.equal(afterExpiry.allowed, true);
    assert.equal(afterExpiry.remaining, 4);
    assert.equal(afterExpiry.resetAt, 121_000);
    assert.equal(await first.checkConnection(), true);
  } finally {
    await pool.query(`DROP TABLE IF EXISTS ${tableName}`);
  }
});
