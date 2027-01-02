import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { PostgresAiQuotaStore } from "./postgres-ai-quota-store.js";

const connectionString = process.env.BALABASE_TEST_POSTGRES_URL;
const enabled = process.env.CI === "true" &&
  process.env.BALABASE_RUN_POSTGRES_INTEGRATION === "true" &&
  typeof connectionString === "string" && connectionString.length > 0;

test("PostgreSQL AI quota is atomic, idempotent, isolated and concurrency-safe",
  { skip: enabled ? false : "Disposable CI PostgreSQL service is not enabled." },
  async t => {
    const parsed = new URL(connectionString);
    if (decodeURIComponent(parsed.pathname) !== "/balabase_test" ||
        !["postgres", "localhost", "127.0.0.1"].includes(parsed.hostname)) {
      throw new Error("Only the disposable local CI PostgreSQL database is permitted.");
    }
    const pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 5000 });
    const schemaName = `balabase_ai_${randomUUID().replaceAll("-", "")}`;
    const store = new PostgresAiQuotaStore({ pool, schemaName });
    t.after(async () => {
      await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      store.close();
      await pool.end();
    });

    const first = await store.consume({
      requestId: "request-one", projectId: "project-a", inputChars: 30,
      maxRequestsPerDay: 2, now: 1100, periodStart: 0
    });
    assert.equal(first.allowed, true);
    assert.equal(first.usage.requests, 1);
    assert.equal(first.usage.inputChars, 30);
    assert.equal(await store.recordOutput({
      requestId: "request-one", projectId: "project-a", outputChars: 40, now: 1200
    }), true);
    assert.equal(await store.recordOutput({
      requestId: "request-one", projectId: "project-a", outputChars: 40, now: 1250
    }), true);
    assert.equal((await store.getUsage("project-a", 0)).outputChars, 40);

    const duplicate = await store.consume({
      requestId: "request-one", projectId: "project-a", inputChars: 30,
      maxRequestsPerDay: 2, now: 1300, periodStart: 0
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.usage.requests, 1);
    await assert.rejects(() => store.consume({
      requestId: "request-one", projectId: "project-a", inputChars: 31,
      maxRequestsPerDay: 2, now: 1350, periodStart: 0
    }), error => error.code === "AI_USAGE_IDEMPOTENCY_CONFLICT");
    assert.equal(await store.recordOutput({
      requestId: "missing", projectId: "project-a", outputChars: 2
    }), false);

    const concurrent = await Promise.all(Array.from({ length: 32 }, (_, i) =>
      store.consume({
        requestId: `parallel-${i}`, projectId: "parallel-project",
        inputChars: 1, maxRequestsPerDay: 5, now: 2000, periodStart: 0
      })
    ));
    assert.equal(concurrent.filter(result => result.allowed).length, 5);
    assert.equal(concurrent.filter(result => !result.allowed).length, 27);
    assert.equal((await store.getUsage("parallel-project", 0)).requests, 5);
    assert.equal((await store.getUsage("another-project", 0)).requests, 0);
    // Account quotas live in a separate table family, even when IDs match.
    await store.consume({ requestId: "project-same-id", projectId: "account-same-id", inputChars: 3, maxRequestsPerDay: 5, now: 2100, periodStart: 0 });
    const accountUse = await store.consumeAccount({ requestId: "account-same-id", accountId: "same-id", inputChars: 8, maxRequestsPerDay: 5, now: 2101, periodStart: 0 });
    assert.equal(accountUse.allowed, true);
    assert.equal((await store.getUsage("account-same-id", 0)).inputChars, 3);
    assert.equal((await store.getAccountUsage("same-id", 0)).inputChars, 8);
    assert.equal(await store.recordAccountOutput({ requestId: "account-same-id", accountId: "same-id", outputChars: 11, now: 2102 }), true);
    assert.equal((await store.getAccountUsage("same-id", 0)).outputChars, 11);

    await pool.query(`INSERT INTO "${schemaName}".ai_usage_buckets
      (project_id,period_start,requests,input_chars,output_chars,updated_at)
      VALUES($1,$2,$3,$4,0,$5)`,
      ["overflow-project", 0, 1, String(Number.MAX_SAFE_INTEGER), 100]);
    await assert.rejects(() => store.consume({
      requestId: "overflow", projectId: "overflow-project",
      inputChars: 1, maxRequestsPerDay: 10, now: 200, periodStart: 0
    }), error => error.code === "AI_USAGE_OVERFLOW");
    assert.equal(await store.checkConnection(), true);
    assert.equal(store.close(), true);
    assert.equal(store.close(), false);
  });

test("PostgreSQL AI quota validates inputs and rejects unsafe schemas before database access", async () => {
  let calls = 0;
  const pool = {
    async query() { calls += 1; return { rows: [] }; },
    async connect() { throw new Error("Connection is not expected."); }
  };
  assert.throws(() => new PostgresAiQuotaStore({ pool, schemaName: "bad-name" }),
    error => error.code === "INVALID_AI_SCHEMA");
  const store = new PostgresAiQuotaStore({ pool });
  await assert.rejects(() => store.consume({
    requestId: "r", projectId: "p", inputChars: -1,
    maxRequestsPerDay: 1, now: 1, periodStart: 0
  }), error => error.code === "INVALID_AI_USAGE");
  assert.equal(calls, 0);
  store.close();
});
