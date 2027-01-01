import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SQLiteProjectStore } from "../security/sqlite-project-store.js";
import { SQLiteFunctionJobQueue } from "./sqlite-function-job-queue.js";

function fixture() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "balabase-function-queue-"));
  const databasePath = path.join(directory, "projects.sqlite");
  const projects = new SQLiteProjectStore(databasePath);
  const project = projects.createProject({ name: "Function queue", ownerUserId: "owner-1" });
  const queue = new SQLiteFunctionJobQueue(databasePath);
  return { directory, projects, project, queue };
}

test("persists queued function jobs and claims them with bounded leases", () => {
  const f = fixture();
  try {
    assert.equal(Number(f.queue.db.prepare("PRAGMA synchronous").get().synchronous), 2);
    assert.equal(f.queue.checkConnection(), true);
    const job = f.queue.enqueue({ projectId: f.project.id, functionName: "thumbnail.process", payload: { fileId: "f1" }, now: 1000 });
    assert.equal(job.status, "queued");
    assert.deepEqual(job.payload, { fileId: "f1" });
    assert.equal(f.queue.claim({ workerId: "worker-1", now: 1000, leaseMs: 5000 }).status, "running");
    assert.equal(f.queue.claim({ workerId: "worker-2", now: 1000, leaseMs: 5000 }), null);
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("requires the current unexpired lease to complete or fail jobs", () => {
  const f = fixture();
  try {
    const job = f.queue.enqueue({ projectId: f.project.id, functionName: "report.generate", now: 1000 });
    const claimed = f.queue.claim({ workerId: "worker-1", now: 1000, leaseMs: 5000 });
    assert.throws(() => f.queue.complete({ id: job.id, leaseToken: "wrong", result: () => "not JSON", now: 1500 }), { code: "INVALID_JOB_JSON" });
    assert.equal(f.queue.complete({ id: job.id, leaseToken: "wrong", result: { ok: true }, now: 2000 }), false);
    assert.equal(f.queue.complete({ id: job.id, leaseToken: claimed.leaseToken, result: { ok: true }, now: 2000 }), true);
    assert.equal(f.queue.get(job.id).status, "succeeded");
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("requeues expired leases and permanently fails jobs after max attempts", () => {
  const f = fixture();
  try {
    const job = f.queue.enqueue({ projectId: f.project.id, functionName: "sync.run", maxAttempts: 1, now: 1000 });
    f.queue.claim({ workerId: "worker-1", now: 1000, leaseMs: 1000 });
    assert.equal(f.queue.claim({ workerId: "worker-2", now: 2000, leaseMs: 1000 }), null);
    assert.equal(f.queue.get(job.id).status, "failed");
    assert.equal(f.queue.get(job.id).errorCode, "LEASE_EXPIRED");
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("retries explicit failures until the configured attempt limit", () => {
  const f = fixture();
  try {
    const job = f.queue.enqueue({ projectId: f.project.id, functionName: "email.send", maxAttempts: 2, now: 1000 });
    const first = f.queue.claim({ workerId: "w1", now: 1000, leaseMs: 5000 });
    assert.equal(f.queue.fail({ id: job.id, leaseToken: first.leaseToken, errorCode: "TEMPORARY_FAILURE", retryDelayMs: 100, now: 1100 }), true);
    const second = f.queue.claim({ workerId: "w2", now: 1200, leaseMs: 5000 });
    assert.equal(f.queue.fail({ id: job.id, leaseToken: second.leaseToken, errorCode: "FINAL_FAILURE", now: 1300 }), true);
    assert.equal(f.queue.get(job.id).status, "failed");
    assert.equal(f.queue.get(job.id).attempts, 2);
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("enforces payload, identity, worker and project isolation constraints", () => {
  const f = fixture();
  try {
    assert.throws(() => f.queue.enqueue({ projectId: f.project.id, functionName: "bad name" }), { code: "INVALID_JOB" });
    assert.throws(() => f.queue.enqueue({ projectId: f.project.id, functionName: "test.run", payload: "x".repeat(70000) }), { code: "JOB_DATA_TOO_LARGE" });
    assert.throws(() => f.queue.enqueue({ projectId: f.project.id, functionName: "test.run", payload: () => "not JSON" }), { code: "INVALID_JOB_JSON" });
    assert.throws(() => f.queue.enqueue({ projectId: f.project.id, functionName: "test.run", payload: Symbol("not JSON") }), { code: "INVALID_JOB_JSON" });
    assert.throws(() => f.queue.claim({ workerId: "", leaseMs: 1000 }), { code: "INVALID_WORKER_LEASE" });
    assert.equal(f.queue.listProject("another-project").length, 0);
    assert.equal(f.queue.close(), true);
    assert.equal(f.queue.checkConnection(), false);
    assert.equal(f.queue.close(), false);
  } finally {
    f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});

test("retains queued jobs across a database connection restart", () => {
  const f = fixture();
  try {
    const job = f.queue.enqueue({
      projectId: f.project.id,
      functionName: "durable.afterRestart",
      payload: { checkpoint: "committed" },
      now: 5000
    });
    f.queue.close();

    const reopened = new SQLiteFunctionJobQueue(
      path.join(f.directory, "projects.sqlite")
    );
    try {
      const restored = reopened.get(job.id);
      assert.equal(restored.status, "queued");
      assert.deepEqual(restored.payload, { checkpoint: "committed" });
      assert.equal(restored.projectId, f.project.id);
    } finally {
      reopened.close();
    }
  } finally {
    f.projects.close();
    rmSync(f.directory, { recursive: true, force: true });
  }
});


test("worker claims only explicitly registered function names", () => {
  const f = fixture();
  try {
    const customer = f.queue.enqueue({ projectId: f.project.id, functionName: "customer.custom", now: 1000 });
    const platform = f.queue.enqueue({ projectId: f.project.id, functionName: "platform.health-check", now: 1001 });
    assert.equal(f.queue.claim({ workerId: "trusted-worker", now: 1002, leaseMs: 5000, functionNames: [] }), null);
    assert.equal(f.queue.get(customer.id).status, "queued");
    const claimed = f.queue.claim({
      workerId: "trusted-worker", now: 1002, leaseMs: 5000,
      functionNames: ["platform.health-check"]
    });
    assert.equal(claimed.id, platform.id);
    assert.equal(f.queue.get(customer.id).status, "queued");
    assert.throws(() => f.queue.claim({
      workerId: "trusted-worker", now: 1002, leaseMs: 5000,
      functionNames: ["bad name"]
    }), { code: "INVALID_WORKER_FUNCTIONS" });
  } finally {
    f.queue.close(); f.projects.close(); rmSync(f.directory, { recursive: true, force: true });
  }
});
