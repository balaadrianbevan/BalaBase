import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteRefreshTokenStore } from "./refresh-token-store.js";
import { BalaBaseRefreshTokenService, RefreshTokenError } from "./refresh-token-service.js";

test("refresh tokens rotate and reject replay by revoking the entire family", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-refresh-"));
  const store = new SQLiteRefreshTokenStore(path.join(directory, "refresh.sqlite"));
  let now = 1_800_000_000_000;
  const service = new BalaBaseRefreshTokenService({ store, clock: () => now });
  try {
    const first = service.issue("refresh-user");
    const second = service.rotate(first.token);
    assert.equal(second.userId, "refresh-user");
    assert.throws(
      () => service.rotate(first.token),
      error => error instanceof RefreshTokenError &&
        error.code === "REFRESH_TOKEN_REPLAY_DETECTED" &&
        error.userId === "refresh-user" &&
        typeof error.familyId === "string"
    );
    assert.throws(() => service.rotate(second.token), error => ["INVALID_REFRESH_TOKEN", "REFRESH_TOKEN_REPLAY_DETECTED"].includes(error.code));
    assert.equal(store.checkConnection(), true);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("refresh tokens expire and user-wide revocation is persisted", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-refresh-expiry-"));
  const store = new SQLiteRefreshTokenStore(path.join(directory, "refresh.sqlite"));
  let now = 1_800_000_000_000;
  const service = new BalaBaseRefreshTokenService({ store, ttlMs: 60_000, clock: () => now });
  try {
    const first = service.issue("refresh-user-2");
    now += 61_000;
    assert.throws(() => service.rotate(first.token), error => error.code === "INVALID_REFRESH_TOKEN");
    const second = service.issue("refresh-user-2");
    assert.equal(service.revokeAllForUser("refresh-user-2"), 2);
    assert.throws(() => service.rotate(second.token), error => ["INVALID_REFRESH_TOKEN", "REFRESH_TOKEN_REPLAY_DETECTED"].includes(error.code));
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test("refresh rotation preserves device session identity and supports targeted revocation", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-refresh-device-"));
  const store = new SQLiteRefreshTokenStore(path.join(directory, "refresh.sqlite"));
  const service = new BalaBaseRefreshTokenService({ store });
  const sessionId = "123e4567-e89b-42d3-a456-426614174000";
  try {
    const first = service.issue("refresh-device-user", sessionId);
    const second = service.rotate(first.token);
    assert.equal(second.sessionId, sessionId);
    assert.equal(service.revokeForSession("refresh-device-user", sessionId), 2);
    assert.throws(
      () => service.rotate(second.token),
      error => error.code === "INVALID_REFRESH_TOKEN"
    );
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rotated refresh token can be rebound to its replacement access session", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-refresh-rebind-"));
  const store = new SQLiteRefreshTokenStore(path.join(directory, "refresh.sqlite"));
  const service = new BalaBaseRefreshTokenService({ store });
  const oldSessionId = "123e4567-e89b-42d3-a456-426614174000";
  const newSessionId = "123e4567-e89b-42d3-a456-426614174001";
  try {
    const first = service.issue("refresh-rebind-user", oldSessionId);
    const rotated = service.rotate(first.token);
    assert.equal(rotated.sessionId, oldSessionId);
    assert.equal(service.bindToSession(rotated.token, "refresh-rebind-user", newSessionId), true);
    assert.equal(service.revokeForSession("refresh-rebind-user", oldSessionId), 1);
    assert.equal(service.revokeForSession("refresh-rebind-user", newSessionId), 1);
    assert.throws(() => service.rotate(rotated.token), error => error.code === "INVALID_REFRESH_TOKEN");
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test("concurrent refresh rotations across independent SQLite connections allow one winner and revoke the family on replay", async () => {
  const { Worker } = await import("node:worker_threads");
  const { randomBytes } = await import("node:crypto");
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-refresh-concurrency-"));
  const databasePath = path.join(directory, "refresh.sqlite");
  const store = new SQLiteRefreshTokenStore(databasePath);
  const now = new Date().toISOString();
  const currentHash = randomBytes(32).toString("hex");
  const familyId = "concurrent-refresh-family";
  const userId = "concurrent-refresh-user";
  const nextHashes = [
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex")
  ];
  const workers = [];
  try {
    store.create({
      tokenHash: currentHash,
      familyId,
      userId,
      createdAt: now,
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    });

    const ready = [];
    for (const nextHash of nextHashes) {
      const worker = new Worker(
        new URL("./refresh-token-concurrency-worker.js", import.meta.url),
        { workerData: { databasePath, currentHash, nextHash } }
      );
      workers.push(worker);
      ready.push(new Promise((resolve, reject) => {
        worker.once("message", message => message.ready ? resolve() : reject(new Error("Worker did not become ready.")));
        worker.once("error", reject);
      }));
    }
    await Promise.all(ready);

    const results = await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
      worker.once("message", message => resolve(message.result));
      worker.once("error", reject);
      worker.postMessage("rotate");
    })));

    assert.deepEqual(
      results.map(result => result.status).sort(),
      ["replay", "rotated"]
    );
    const rows = store.db.prepare(
      "SELECT revoked_at FROM refresh_tokens WHERE family_id = ?"
    ).all(familyId);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => typeof row.revoked_at === "string"));
  } finally {
    await Promise.all(workers.map(worker => worker.terminate().catch(() => {})));
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
