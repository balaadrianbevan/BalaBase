import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPostgreSQLRateLimitPool } from "./postgresql-rate-limit-pool.js";

test("pool loader leaves PostgreSQL disabled when neither setting is supplied", async () => {
  assert.equal(await loadPostgreSQLRateLimitPool(), null);
});

test("pool loader rejects partial configuration rather than falling back silently", async () => {
  await assert.rejects(
    () => loadPostgreSQLRateLimitPool({ modulePath: "/trusted/pool.mjs" }),
    /requires both/
  );
  await assert.rejects(
    () => loadPostgreSQLRateLimitPool({ connectionString: "postgres://example.invalid/db" }),
    /requires both/
  );
});

test("pool loader requires an absolute trusted module path", async () => {
  await assert.rejects(
    () => loadPostgreSQLRateLimitPool({
      modulePath: "./pool.mjs",
      connectionString: "postgres://example.invalid/db"
    }),
    /must be absolute/
  );
});

test("pool loader invokes the host factory with the connection string", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-pg-pool-"));
  const modulePath = path.join(directory, "pool.mjs");
  writeFileSync(modulePath, `
    export async function createPool({ connectionString }) {
      return {
        connectionString,
        async query() { return { rows: [] }; },
        async end() {}
      };
    }
  `);
  try {
    const pool = await loadPostgreSQLRateLimitPool({
      modulePath,
      connectionString: "postgres://host-owned.example/db"
    });
    assert.equal(pool.connectionString, "postgres://host-owned.example/db");
    assert.equal(typeof pool.query, "function");
    await pool.end();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("pool loader sanitizes host factory initialization errors", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-pg-pool-error-"));
  const modulePath = path.join(directory, "pool.mjs");
  writeFileSync(modulePath, 'export async function createPool() { throw new Error("private-database-password"); }\n');
  try {
    await assert.rejects(
      () => loadPostgreSQLRateLimitPool({
        modulePath,
        connectionString: "postgres://host-owned.example/db"
      }),
      error => error.message === "The configured PostgreSQL rate-limit pool could not be initialized." &&
        !error.message.includes("private-database-password")
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("pool loader rejects modules that do not export a pool factory", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-pg-pool-invalid-"));
  const modulePath = path.join(directory, "invalid.mjs");
  writeFileSync(modulePath, "export const notAPoolFactory = true;\n");
  try {
    await assert.rejects(
      () => loadPostgreSQLRateLimitPool({
        modulePath,
        connectionString: "postgres://host-owned.example/db"
      }),
      /must export createPool/
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
