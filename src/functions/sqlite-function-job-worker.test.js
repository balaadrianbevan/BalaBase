import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SQLiteProjectStore } from "../security/sqlite-project-store.js";
import { SQLiteFunctionJobQueue } from "./sqlite-function-job-queue.js";
import { SQLiteFunctionJobWorker } from "./sqlite-function-job-worker.js";

function fixture() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "balabase-function-worker-"));
  const databasePath = path.join(directory, "projects.sqlite");
  const projects = new SQLiteProjectStore(databasePath);
  const project = projects.createProject({ name: "Worker", ownerUserId: "owner-1" });
  const queue = new SQLiteFunctionJobQueue(databasePath);
  return { directory, projects, project, queue };
}

test("worker executes only explicitly registered handlers and persists a fenced result", async () => {
  const f = fixture();
  try {
    const allowed = f.queue.enqueue({ projectId: f.project.id, functionName: "platform.health-check", now: 1000 });
    const unregistered = f.queue.enqueue({ projectId: f.project.id, functionName: "customer.custom-code", now: 1001 });
    const worker = new SQLiteFunctionJobWorker({
      queue: f.queue,
      handlers: { "platform.health-check": async job => ({ healthy: true, projectId: job.projectId }) },
      clock: () => 2000,
      retryBaseDelayMs: 0,
      retryMaxDelayMs: 0
    });
    const result = await worker.pollOnce();
    assert.equal(result.completed, true);
    assert.equal(f.queue.get(allowed.id).status, "succeeded");
    assert.deepEqual(f.queue.get(allowed.id).result, { healthy: true, projectId: f.project.id });
    assert.equal(f.queue.get(unregistered.id).status, "queued");
    assert.equal(worker.getStatus().succeeded, 1);
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("worker retries transient handler failures and emits durable job state", async () => {
  const f = fixture();
  try {
    const job = f.queue.enqueue({ projectId: f.project.id, functionName: "platform.health-check", maxAttempts: 2, now: 1000 });
    let calls = 0;
    const events = [];
    const worker = new SQLiteFunctionJobWorker({
      queue: f.queue,
      handlers: { "platform.health-check": async () => {
        calls++;
        if (calls === 1) { const error = new Error("temporary"); error.code = "TEMPORARY_FAILURE"; throw error; }
        return { healthy: true };
      } },
      clock: () => 2000,
      retryBaseDelayMs: 0,
      retryMaxDelayMs: 0,
      onJobEvent: async value => events.push(value.status)
    });
    const first = await worker.pollOnce();
    assert.equal(first.errorCode, "TEMPORARY_FAILURE");
    assert.equal(f.queue.get(job.id).status, "queued");
    const second = await worker.pollOnce();
    assert.equal(second.completed, true);
    assert.equal(f.queue.get(job.id).status, "succeeded");
    assert.deepEqual(events, ["queued", "succeeded"]);
    assert.equal(worker.getStatus().retried, 1);
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("worker rejects invalid handler names and lease timing that can outlive its lease", () => {
  const f = fixture();
  try {
    assert.throws(() => new SQLiteFunctionJobWorker({ queue: f.queue, handlers: { "bad name": () => ({}) } }), { code: "INVALID_HANDLERS" });
    assert.throws(() => new SQLiteFunctionJobWorker({
      queue: f.queue, handlers: { "platform.health-check": () => ({}) },
      leaseMs: 1000, handlerTimeoutMs: 1000
    }), { code: "INVALID_WORKER_CONFIG" });
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("worker shutdown is idempotent and stops polling", async () => {
  const f = fixture();
  try {
    const worker = new SQLiteFunctionJobWorker({
      queue: f.queue, handlers: { "platform.health-check": () => ({ healthy: true }) },
      pollIntervalMs: 10000
    });
    assert.equal(worker.start(), true);
    assert.equal(worker.start(), false);
    assert.equal(await worker.stop(), true);
    assert.equal(await worker.stop(), false);
    assert.equal(worker.getStatus().running, false);
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});
