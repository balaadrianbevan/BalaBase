
/*
 * BALABASE AUDIT ANCHOR RETRY STORE TESTS
 * Version: 1.7.0
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DatabaseShardMigrationAuditAnchorRetryStore
} from "./database-shard-migration-audit-anchor-retry-store.js";

let now = 1000000;

function setup(t) {
  now = 1000000;

  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-retry-store-")
  );

  const store = new DatabaseShardMigrationAuditAnchorRetryStore({
    databasePath: path.join(directory, "retries.sqlite"),
    clock: () => now
  });

  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return store;
}

function create(store, overrides = {}) {
  return store.create({
    requestId: "request-retry-1",
    revision: 1,
    maxAttempts: 3,
    ...overrides
  });
}

test("1. creates a durable retry schedule", t => {
  const store = setup(t);
  const item = create(store);

  assert.equal(item.status, "SCHEDULED");
  assert.equal(item.attempts, 0);
  assert.equal(item.maxAttempts, 3);
  assert.equal(item.nextAttemptAt, now);
});

test("2. repeated creation does not reset attempts", t => {
  const store = setup(t);

  create(store);

  const [claim] = store.claimDue("worker-A");
  store.recordFailureWithClaim({
    requestId: claim.requestId,
    revision: claim.revision,
    workerId: "worker-A",
    claimToken: claim.claimToken,
    nextAttemptAt: now + 5000,
    errorMessage: "Temporary provider failure"
  });

  const second = create(store);

  assert.equal(second.attempts, 1);
  assert.equal(second.status, "SCHEDULED");
  assert.equal(second.nextAttemptAt, now + 5000);
});

test("3. future retry items cannot be claimed early", t => {
  const store = setup(t);

  create(store, { nextAttemptAt: now + 5000 });

  assert.equal(store.claimDue("worker-A").length, 0);

  now += 5000;

  assert.equal(store.claimDue("worker-A").length, 1);
});

test("4. only one worker can claim a due retry", t => {
  const store = setup(t);
  create(store);

  const first = store.claimDue("worker-A");
  const second = store.claimDue("worker-B");

  assert.equal(first.length, 1);
  assert.equal(second.length, 0);
  assert.equal(first[0].workerId, "worker-A");
});

test("5. claim tokens are unique", t => {
  const store = setup(t);

  create(store, { requestId: "request-A" });
  create(store, { requestId: "request-B" });

  const claims = store.claimDue("worker-A", 2);

  assert.equal(claims.length, 2);
  assert.notEqual(
    claims[0].claimToken,
    claims[1].claimToken
  );
});

test("6. another worker cannot complete a claim", t => {
  const store = setup(t);
  create(store);

  const [claim] = store.claimDue("worker-A");

  assert.throws(
    () => store.completeWithClaim(
      claim.requestId,
      claim.revision,
      "worker-B",
      claim.claimToken
    ),
    error => error.code === "CLAIM_NOT_OWNED"
  );
});

test("7. an expired claim can be reclaimed", t => {
  const store = setup(t);
  create(store);

  const [first] = store.claimDue("worker-A", 1, 1000);

  now += 1001;

  const [second] = store.claimDue("worker-B", 1, 1000);

  assert.equal(second.workerId, "worker-B");
  assert.notEqual(second.claimToken, first.claimToken);
});

test("8. an expired worker cannot record a failure", t => {
  const store = setup(t);
  create(store);

  const [claim] = store.claimDue("worker-A", 1, 1000);

  now += 1001;

  assert.throws(
    () => store.recordFailureWithClaim({
      requestId: claim.requestId,
      revision: claim.revision,
      workerId: "worker-A",
      claimToken: claim.claimToken,
      nextAttemptAt: now + 5000,
      errorMessage: "Late failure"
    }),
    error => error.code === "CLAIM_NOT_OWNED"
  );
});

test("9. failure increments attempts and schedules retry", t => {
  const store = setup(t);
  create(store);

  const [claim] = store.claimDue("worker-A");

  const updated = store.recordFailureWithClaim({
    requestId: claim.requestId,
    revision: claim.revision,
    workerId: "worker-A",
    claimToken: claim.claimToken,
    nextAttemptAt: now + 4000,
    errorMessage: "Provider unavailable"
  });

  assert.equal(updated.attempts, 1);
  assert.equal(updated.status, "SCHEDULED");
  assert.equal(updated.nextAttemptAt, now + 4000);
  assert.equal(updated.lastError, "Provider unavailable");
  assert.equal(updated.claimToken, null);
});

test("10. maximum attempts move an item to EXHAUSTED", t => {
  const store = setup(t);
  create(store, { maxAttempts: 1 });

  const [claim] = store.claimDue("worker-A");

  const updated = store.recordFailureWithClaim({
    requestId: claim.requestId,
    revision: claim.revision,
    workerId: "worker-A",
    claimToken: claim.claimToken,
    nextAttemptAt: now + 1000,
    errorMessage: "Permanent failure"
  });

  assert.equal(updated.attempts, 1);
  assert.equal(updated.status, "EXHAUSTED");
  assert.equal(store.claimDue("worker-B").length, 0);
});

test("11. a valid owner can complete a claimed item", t => {
  const store = setup(t);
  create(store);

  const [claim] = store.claimDue("worker-A");

  const completed = store.completeWithClaim(
    claim.requestId,
    claim.revision,
    "worker-A",
    claim.claimToken
  );

  assert.equal(completed.status, "COMPLETED");
  assert.equal(completed.claimToken, null);
});

test("12. completed items cannot be claimed again", t => {
  const store = setup(t);
  create(store);

  const [claim] = store.claimDue("worker-A");

  store.completeWithClaim(
    claim.requestId,
    claim.revision,
    "worker-A",
    claim.claimToken
  );

  assert.equal(store.claimDue("worker-B").length, 0);
});

test("13. invalid retry inputs are rejected", t => {
  const store = setup(t);

  assert.throws(
    () => store.create({
      requestId: "",
      revision: 1
    }),
    error => error.code === "INVALID_INPUT"
  );

  assert.throws(
    () => store.create({
      requestId: "request-invalid",
      revision: 0
    }),
    error => error.code === "INVALID_REVISION"
  );

  assert.throws(
    () => store.create({
      requestId: "request-invalid",
      revision: 1,
      maxAttempts: 0
    }),
    error => error.code === "INVALID_MAX_ATTEMPTS"
  );
});

test("14. retry records survive store reopening", t => {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-retry-reopen-")
  );

  const databasePath = path.join(directory, "retries.sqlite");

  const first = new DatabaseShardMigrationAuditAnchorRetryStore({
    databasePath,
    clock: () => now
  });

  first.create({
    requestId: "persistent-request",
    revision: 4,
    maxAttempts: 6
  });

  first.close();

  const second = new DatabaseShardMigrationAuditAnchorRetryStore({
    databasePath,
    clock: () => now
  });

  try {
    const saved = second.get("persistent-request", 4);

    assert.ok(saved);
    assert.equal(saved.status, "SCHEDULED");
    assert.equal(saved.maxAttempts, 6);
  } finally {
    second.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
