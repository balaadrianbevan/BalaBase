import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteAiQuotaStore } from "./ai-quota-store.js";
const dir = mkdtempSync(join(tmpdir(), "balabase-ai-quota-"));
const path = join(dir, "usage.sqlite");
let store = new SQLiteAiQuotaStore(path);
const limits = { maxRequests: 2, maxInputTokens: 100, maxOutputTokens: 80 };
try {
  const first = store.consume({
    projectId: "project-1", requestId: "req-1", periodStart: 1000,
    provider: "provider-a", model: "model-a", inputTokens: 30, outputTokens: 20,
    limits, now: 1100
  });
  assert.equal(first.allowed, true);
  assert.equal(first.usage.requests, 1);
  const duplicate = store.consume({
    projectId: "project-1", requestId: "req-1", periodStart: 1000,
    inputTokens: 30, outputTokens: 20, limits, now: 1200
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.usage.requests, 1);
  const second = store.consume({
    projectId: "project-1", requestId: "req-2", periodStart: 1000,
    inputTokens: 70, outputTokens: 60, limits, now: 1300
  });
  assert.equal(second.allowed, true);
  assert.equal(second.usage.requests, 2);
  const denied = store.consume({
    projectId: "project-1", requestId: "req-3", periodStart: 1000,
    inputTokens: 1, outputTokens: 1, limits, now: 1400
  });
  assert.equal(denied.allowed, false);
  assert.equal(denied.reason, "QUOTA_EXCEEDED");
  assert.equal(store.getUsage("project-2", 1000).requests, 0);
  assert.throws(() => store.consume({ projectId: "p", periodStart: 0, limits: {} }), { code: "INVALID_AI_USAGE" });
  assert.equal(store.checkConnection(), true);
  store.close();
  store = new SQLiteAiQuotaStore(path);
  assert.equal(store.getUsage("project-1", 1000).inputTokens, 100);
  console.log("BalaBase AI quota store tests passed.");
} finally {
  try { store.close(); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
