
/*
 * BALABASE AUDIT ANCHOR RETRY MANAGER TESTS
 * Version: 1.7.1
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DatabaseShardMigrationAuditAnchorRetryStore
} from "./database-shard-migration-audit-anchor-retry-store.js";

import {
  DatabaseShardMigrationAuditAnchorRetryManager,
  calculateRetryDelay
} from "./database-shard-migration-audit-anchor-retry-manager.js";

let now = 2000000;

function setup(t, options = {}) {
  now = 2000000;

  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-retry-manager-")
  );

  const store = new DatabaseShardMigrationAuditAnchorRetryStore({
    databasePath: path.join(directory, "retries.sqlite"),
    clock: () => now
  });

  const manager = new DatabaseShardMigrationAuditAnchorRetryManager({
    store,
    clock: () => now,
    workerId: "retry-manager-test-worker",
    random: () => 0.5,
    ...options
  });

  t.after(() => {
    manager.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return { store, manager };
}

function schedule(manager, overrides = {}) {
  return manager.schedule(
    overrides.requestId ?? "manager-request-1",
    overrides.revision ?? 1
  );
}

test("1. calculates exponential retry delays", () => {
  const options = {
    baseDelayMs: 1000,
    maxDelayMs: 10000,
    jitterRatio: 0,
    random: () => 0.5
  };

  assert.equal(calculateRetryDelay(1, options), 1000);
  assert.equal(calculateRetryDelay(2, options), 2000);
  assert.equal(calculateRetryDelay(3, options), 4000);
  assert.equal(calculateRetryDelay(4, options), 8000);
});

test("2. retry delay never exceeds the configured maximum", () => {
  const delay = calculateRetryDelay(20, {
    baseDelayMs: 1000,
    maxDelayMs: 5000,
    jitterRatio: 0,
    random: () => 0.5
  });

  assert.equal(delay, 5000);
});

test("3. jitter remains inside the permitted range", () => {
  const minimum = calculateRetryDelay(1, {
    baseDelayMs: 1000,
    maxDelayMs: 5000,
    jitterRatio: 0.2,
    random: () => 0
  });

  const maximum = calculateRetryDelay(1, {
    baseDelayMs: 1000,
    maxDelayMs: 5000,
    jitterRatio: 0.2,
    random: () => 0.999
  });

  assert.equal(minimum, 800);
  assert.ok(maximum <= 1200);
  assert.ok(maximum >= 1199);
});

test("4. rejects invalid retry policy values", () => {
  assert.throws(
    () => calculateRetryDelay(0),
    error => error.code === "INVALID_ATTEMPT"
  );

  assert.throws(
    () => calculateRetryDelay(1, {
      jitterRatio: 2
    }),
    error => error.code === "INVALID_JITTER"
  );

  assert.throws(
    () => calculateRetryDelay(1, {
      random: () => 1
    }),
    error => error.code === "INVALID_RANDOM_VALUE"
  );
});

test("5. manager creates an initial retry schedule", t => {
  const { manager } = setup(t);

  const item = schedule(manager);

  assert.equal(item.status, "SCHEDULED");
  assert.equal(item.attempts, 0);
  assert.equal(item.nextAttemptAt, now);
});

test("6. manager claims due retry items", t => {
  const { manager } = setup(t);

  schedule(manager);

  const claimed = manager.claimDue();

  assert.equal(claimed.length, 1);
  assert.equal(
    claimed[0].workerId,
    "retry-manager-test-worker"
  );
  assert.ok(claimed[0].claimToken);
});

test("7. manager schedules a failed attempt with backoff", t => {
  const { manager } = setup(t, {
    baseDelayMs: 2000,
    maxDelayMs: 10000,
    jitterRatio: 0
  });

  schedule(manager);

  const [claim] = manager.claimDue();

  const updated = manager.recordFailure(
    claim,
    new Error("Temporary external provider failure")
  );

  assert.equal(updated.attempts, 1);
  assert.equal(updated.status, "SCHEDULED");
  assert.equal(updated.nextAttemptAt, now + 2000);
  assert.equal(
    updated.lastError,
    "Temporary external provider failure"
  );
});

test("8. manager increases delay on subsequent failures", t => {
  const { manager } = setup(t, {
    baseDelayMs: 1000,
    maxDelayMs: 10000,
    jitterRatio: 0
  });

  schedule(manager);

  const [firstClaim] = manager.claimDue();

  manager.recordFailure(
    firstClaim,
    new Error("First failure")
  );

  now += 1000;

  const [secondClaim] = manager.claimDue();

  assert.ok(secondClaim);

  const second = manager.recordFailure(
    secondClaim,
    new Error("Second failure")
  );

  assert.equal(second.attempts, 2);
  assert.equal(second.nextAttemptAt, now + 2000);
});

test("9. manager marks successful work as completed", t => {
  const { manager } = setup(t);

  schedule(manager);

  const [claim] = manager.claimDue();
  const completed = manager.markCompleted(claim);

  assert.equal(completed.status, "COMPLETED");
  assert.equal(completed.claimToken, null);
});

test("10. manager cannot complete another worker's claim", t => {
  const { store, manager } = setup(t);

  schedule(manager);

  const [claim] = manager.claimDue();

  assert.throws(
    () => store.completeWithClaim(
      claim.requestId,
      claim.revision,
      "different-worker",
      claim.claimToken
    ),
    error => error.code === "CLAIM_NOT_OWNED"
  );
});

test("11. exhausted retries are not scheduled again", t => {
  const { manager } = setup(t, {
    maxAttempts: 1,
    baseDelayMs: 1000,
    jitterRatio: 0
  });

  schedule(manager);

  const [claim] = manager.claimDue();

  const exhausted = manager.recordFailure(
    claim,
    new Error("Final failure")
  );

  assert.equal(exhausted.status, "EXHAUSTED");
  assert.equal(manager.claimDue().length, 0);
});

test("12. manager can renew an active claim", t => {
  const { manager } = setup(t);

  schedule(manager);

  const [claim] = manager.claimDue();

  const renewed = manager.renewClaim(claim);

  assert.equal(
    renewed.workerId,
    "retry-manager-test-worker"
  );
  assert.equal(renewed.leaseUntil, now + 30000);
});

test("13. invalid manager configuration is rejected", t => {
  assert.throws(
    () => new DatabaseShardMigrationAuditAnchorRetryManager({
      store: {},
      workerId: "worker"
    }),
    error => error.code === "INVALID_STORE"
  );

  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-retry-invalid-")
  );

  const store = new DatabaseShardMigrationAuditAnchorRetryStore({
    databasePath: path.join(directory, "retries.sqlite")
  });

  try {
    assert.throws(
      () => new DatabaseShardMigrationAuditAnchorRetryManager({
        store,
        maxAttempts: 0
      }),
      error => error.code === "INVALID_MAX_ATTEMPTS"
    );
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("14. manager refuses operations after closing", t => {
  const { manager } = setup(t);

  manager.close();

  assert.throws(
    () => manager.claimDue(),
    error => error.code === "MANAGER_CLOSED"
  );
});

console.log("PASS: audit anchor retry manager tests");
