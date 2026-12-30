import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteFunctionJobStore } from "./function-job-store.js";

const dir = mkdtempSync(join(tmpdir(), "balabase-function-jobs-"));
const path = join(dir, "jobs.sqlite");
let store = new SQLiteFunctionJobStore(path);
try {
  const job = store.create({ id: "job-1", projectId: "project-1", functionId: "fn-1", payload: { event: "created" }, now: 1000, availableAt: 1000 });
  assert.equal(job.status, "queued");
  const lease = store.claimNext("worker-a", { now: 1000, leaseMs: 5000 });
  assert.equal(lease.id, "job-1");
  assert.equal(lease.status, "leased");
  assert.equal(lease.attempts, 1);
  assert.equal(store.complete("job-1", "worker-b", 1100), false);
  assert.equal(store.fail("job-1", "worker-a", "temporary", { now: 1200, retryDelayMs: 500 }), true);
  assert.equal(store.get("job-1").status, "queued");
  assert.equal(store.claimNext("worker-b", { now: 1699 }), null);
  const retry = store.claimNext("worker-b", { now: 1700 });
  assert.equal(retry.attempts, 2);
  assert.equal(store.complete("job-1", "worker-b", 1800), true);
  assert.equal(store.get("job-1").status, "completed");
  assert.equal(store.complete("job-1", "worker-b"), false);

  store.create({ id: "job-2", projectId: "project-1", functionId: "fn-1", payload: {}, now: 2000, availableAt: 2000, maxAttempts: 1 });
  assert.equal(store.claimNext("worker-a", { now: 2000, leaseMs: 1000 }).id, "job-2");
  assert.equal(store.claimNext("worker-b", { now: 3000, leaseMs: 1000 }), null);
  assert.equal(store.get("job-2").status, "failed");

  store.create({ id: "job-4", projectId: "project-1", functionId: "fn-3", payload: {}, now: 3500, availableAt: 3500, maxAttempts: 2 });
  store.claimNext("worker-old", { now: 3500, leaseMs: 1000 });
  assert.equal(store.complete("job-4", "worker-old", 4500), false);
  assert.equal(store.claimNext("worker-new", { now: 4500, leaseMs: 1000 }).id, "job-4");
  assert.equal(store.complete("job-4", "worker-old", 4600), false);
  assert.equal(store.complete("job-4", "worker-new", 4600), true);

  store.create({ id: "job-3", projectId: "project-1", functionId: "fn-2", payload: {}, now: 4000, availableAt: 4000 });
  assert.equal(store.cancel("job-3", 4100), true);
  assert.equal(store.cancel("job-3", 4200), false);
  assert.equal(store.get("job-3").status, "cancelled");

  assert.throws(() => store.create({ projectId: "p", functionId: "f", payload: [] }), { code: "INVALID_FUNCTION_PAYLOAD" });
  assert.throws(() => store.create({ projectId: "p", functionId: "f", payload: { value: "x".repeat(70_000) } }), { code: "FUNCTION_PAYLOAD_TOO_LARGE" });
  assert.equal(store.listForProject("project-1").length, 3);
  assert.equal(store.checkConnection(), true);
  store.close();
  store = new SQLiteFunctionJobStore(path);
  assert.equal(store.get("job-1").status, "completed");
  console.log("BalaBase durable function job store tests passed.");
} finally {
  try { store.close(); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
