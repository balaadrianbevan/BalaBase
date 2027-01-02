import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteAiQuotaStore } from "./ai-quota-store.js";
const dir = mkdtempSync(join(tmpdir(), "balabase-ai-quota-"));
const path = join(dir, "usage.sqlite");
let store = new SQLiteAiQuotaStore(path);
try {
  const first = store.consume({
    projectId: "project-1", requestId: "req-1", inputChars: 30,
    maxRequestsPerDay: 2, now: 1100, periodStart: 0
  });
  assert.equal(first.allowed, true);
  assert.equal(first.usage.requests, 1);
  assert.equal(first.usage.inputChars, 30);
  assert.equal(store.recordOutput({ projectId: "project-1", requestId: "req-1", outputChars: 40, now: 1200 }), true);
  assert.equal(store.recordOutput({ projectId: "project-1", requestId: "req-1", outputChars: 40, now: 1250 }), true);
  assert.equal(store.getUsage("project-1", 0).outputChars, 40);

  const duplicate = store.consume({
    projectId: "project-1", requestId: "req-1", inputChars: 30,
    maxRequestsPerDay: 2, now: 1300, periodStart: 0
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.usage.requests, 1);

  const second = store.consume({
    projectId: "project-1", requestId: "req-2", inputChars: 70,
    maxRequestsPerDay: 2, now: 1400, periodStart: 0
  });
  assert.equal(second.allowed, true);
  assert.equal(second.usage.requests, 2);
  const denied = store.consume({
    projectId: "project-1", requestId: "req-3", inputChars: 1,
    maxRequestsPerDay: 2, now: 1500, periodStart: 0
  });
  assert.equal(denied.allowed, false);
  assert.equal(denied.reason, "QUOTA_EXCEEDED");
  assert.equal(store.getUsage("project-2", 0).requests, 0);
  assert.throws(() => store.consume({
    projectId: "project-1", requestId: "req-1", inputChars: 31,
    maxRequestsPerDay: 2, now: 1350, periodStart: 0
  }), { code: "AI_USAGE_IDEMPOTENCY_CONFLICT" });

  store.consume({
    projectId: "project-2", requestId: "large-1", inputChars: Number.MAX_SAFE_INTEGER,
    maxRequestsPerDay: 3, now: 1600, periodStart: 0
  });
  assert.throws(() => store.consume({
    projectId: "project-2", requestId: "large-2", inputChars: 1,
    maxRequestsPerDay: 3, now: 1700, periodStart: 0
  }), { code: "AI_USAGE_OVERFLOW" });
  assert.equal(store.getUsage("project-2", 0).requests, 1);
  // Separate physical ledgers prevent account/project identifier collisions.
  assert.equal(store.consume({ projectId: "account_123", requestId: "project-collision", inputChars: 4, maxRequestsPerDay: 3, now: 1800, periodStart: 0 }).allowed, true);
  assert.equal(store.consumeAccount({ accountId: "account_123", requestId: "account-request", inputChars: 9, maxRequestsPerDay: 3, now: 1801, periodStart: 0 }).allowed, true);
  assert.equal(store.getUsage("account_123", 0).inputChars, 4);
  assert.equal(store.getAccountUsage("account_123", 0).inputChars, 9);
  assert.equal(store.recordAccountOutput({ accountId: "account_123", requestId: "account-request", outputChars: 12, now: 1802 }), true);
  assert.equal(store.getAccountUsage("account_123", 0).outputChars, 12);
  assert.equal(store.consumeAccount({ accountId: "another-account", requestId: "account-other", inputChars: 1, maxRequestsPerDay: 3, now: 1803, periodStart: 0 }).usage.requests, 1);
  assert.throws(() => store.consume({ projectId: "p", requestId: "r", inputChars: 1, maxRequestsPerDay: -1, now: 0, periodStart: 0 }), { code: "INVALID_AI_USAGE" });
  assert.equal(store.recordOutput({ projectId: "project-1", requestId: "missing", outputChars: 3 }), false);
  assert.equal(store.checkConnection(), true);
  store.close();
  store = new SQLiteAiQuotaStore(path);
  assert.equal(store.getUsage("project-1", 0).inputChars, 100);
  assert.equal(store.getUsage("project-1", 0).outputChars, 40);
  console.log("BalaBase AI quota store tests passed.");
} finally {
  try { store.close(); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
