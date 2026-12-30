import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { SQLiteSessionStore } from "./sqlite-session-store.js";
import { BalaBaseSessionManager, SESSION_CONFIG } from "./session-manager.js";

function makeStore(record) {
  let deleted = false;
  return {
    async create() {},
    async get() { return record; },
    async delete() { deleted = true; },
    async deleteAllForUser() {},
    get deleted() { return deleted; }
  };
}

test("legacy session databases gain device columns without losing existing sessions", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-session-migration-"));
  const databasePath = path.join(directory, "legacy-sessions.sqlite");
  const tokenHash = randomBytes(32).toString("hex");
  const userId = "legacy-session-user";
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);
  legacy.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(tokenHash, userId, createdAt, expiresAt);
  legacy.close();

  const store = new SQLiteSessionStore(databasePath);
  try {
    const session = await store.get(tokenHash);
    assert.equal(session.userId, userId);
    assert.match(session.sessionId, /^[0-9a-f-]{36}$/i);
    const listed = await store.listForUser(userId);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].sessionId, session.sessionId);
    assert.equal(await store.deleteBySessionId(userId, session.sessionId), true);
    assert.equal((await store.listForUser(userId)).length, 0);
    const columns = new Set(store.db.prepare("PRAGMA table_info(sessions)").all().map(row => row.name));
    for (const name of ["session_id", "device_name", "user_agent", "last_seen_at"]) {
      assert.equal(columns.has(name), true);
    }
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("session lifetime is capped at 15 minutes", () => {
  assert.equal(SESSION_CONFIG.durationMinutes, 15);
});

test("rejects legacy sessions whose stored expiry exceeds the current maximum age", async () => {
  const now = Date.now();
  const store = makeStore({
    userId: "legacy-user",
    createdAt: new Date(now - 16 * 60 * 1000).toISOString(),
    expiresAt: new Date(now + 6 * 24 * 60 * 60 * 1000).toISOString(),
    revoked: false
  });
  const manager = new BalaBaseSessionManager(store);
  const result = await manager.validateSession("legacy-session-token-12345678901234567890");
  assert.equal(result, null);
  assert.equal(store.deleted, true);
});

test("accepts a session created within the current lifetime", async () => {
  const now = Date.now();
  const store = makeStore({
    userId: "active-user",
    createdAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 14 * 60 * 1000).toISOString(),
    revoked: false
  });
  const manager = new BalaBaseSessionManager(store);
  const result = await manager.validateSession("active-session-token-12345678901234567890");
  assert.equal(result.userId, "active-user");
  assert.equal(store.deleted, false);
});


test("concurrent device-session revocation across independent SQLite connections has one winner", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-session-revoke-race-"));
  const databasePath = path.join(directory, "sessions.sqlite");
  const userId = "session-race-user";
  const sessionId = randomUUID();
  const seed = new SQLiteSessionStore(databasePath);
  const tokenHash = randomBytes(32).toString("hex");
  try {
    await seed.create(tokenHash, {
      userId,
      sessionId,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString()
    });
    const workers = ["session-worker-a", "session-worker-b"].map(() =>
      new Worker(new URL("./session-revocation-concurrency-worker.js", import.meta.url), {
        workerData: { databasePath, userId, sessionId }
      })
    );
    try {
      await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
        worker.once("message", message => message.ready ? resolve() : reject(new Error("Worker did not initialize.")));
        worker.once("error", reject);
      })));
      const outcomes = await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
        worker.once("message", message => message.success ? resolve(message.revoked) : reject(new Error(message.error)));
        worker.once("error", reject);
        worker.postMessage("revoke");
      })));
      assert.deepEqual(outcomes.sort(), [false, true]);
      assert.equal((await seed.listForUser(userId)).length, 0);
    } finally {
      await Promise.all(workers.map(worker => worker.terminate().catch(() => {})));
    }
  } finally {
    seed.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
