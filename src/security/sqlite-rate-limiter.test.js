import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteBalaBaseRateLimiter } from "./sqlite-rate-limiter.js";

test("persists authentication rate windows across limiter instances", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-rate-limit-"));
  const databasePath = path.join(directory, "limits.sqlite");
  const first = new SQLiteBalaBaseRateLimiter({ databasePath });
  const second = new SQLiteBalaBaseRateLimiter({ databasePath });
  try {
    assert.equal(first.consume("login:127.0.0.1", { windowMs: 60_000, maxRequests: 2 }).allowed, true);
    assert.equal(second.consume("login:127.0.0.1", { windowMs: 60_000, maxRequests: 2 }).allowed, true);
    const blocked = first.consume("login:127.0.0.1", { windowMs: 60_000, maxRequests: 2 });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.equal(first.checkConnection(), true);
    assert.equal(first.reset("login:127.0.0.1"), true);
    assert.equal(second.consume("login:127.0.0.1", { windowMs: 60_000, maxRequests: 2 }).allowed, true);
  } finally {
    first.close();
    second.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("expires old windows and enforces maximum stored keys", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-rate-limit-expiry-"));
  let now = 100_000;
  const limiter = new SQLiteBalaBaseRateLimiter({ databasePath: path.join(directory, "limits.sqlite"), maxKeys: 1, clock: () => now });
  try {
    assert.equal(limiter.consume("first", { windowMs: 1000, maxRequests: 1 }).allowed, true);
    assert.equal(limiter.consume("second", { windowMs: 1000, maxRequests: 1 }).allowed, false);
    now += 1001;
    assert.equal(limiter.consume("second", { windowMs: 1000, maxRequests: 1 }).allowed, true);
    assert.equal(limiter.size, 1);
  } finally {
    limiter.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
