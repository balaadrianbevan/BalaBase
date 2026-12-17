
/*
 * BALABASE RECOVERY AUDIT ANCHOR WORKER TESTS
 * Version: 1.6.1
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditAnchorOutbox
} from "./database-shard-migration-recovery-authorization-audit-anchor-outbox.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator
} from "./database-shard-migration-recovery-authorization-audit-anchor-coordinator.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditAnchorWorker
} from "./database-shard-migration-recovery-authorization-audit-anchor-worker.js";

let now = 1000000;

function setup(t) {
  now = 1000000;

  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-anchor-worker-")
  );

  const outbox =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorOutbox({
      databasePath: path.join(directory, "outbox.sqlite"),
      clock: () => now
    });

  t.after(() => {
    outbox.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return outbox;
}

function checkpoint(overrides = {}) {
  return {
    requestId: "request-worker-1",
    revision: 1,
    eventCount: 3,
    headHash: "a".repeat(64),
    snapshotHash: "b".repeat(64),
    checkpointHash: "c".repeat(64),
    ...overrides
  };
}

function provider() {
  const remote = new Map();

  return {
    async publishCheckpoint(input) {
      const receipt = {
        ...input,
        anchorId: `anchor-${input.requestId}-${input.revision}`,
        anchoredAt: new Date(now).toISOString(),
        proof: `proof-${input.checkpointHash}`
      };

      remote.set(
        `${input.requestId}:${input.revision}`,
        receipt
      );

      return receipt;
    },

    async getCheckpoint(input) {
      return remote.get(
        `${input.requestId}:${input.revision}`
      ) ?? null;
    },

    async verifyReceipt(receipt) {
      return receipt.proof === `proof-${receipt.checkpointHash}`;
    }
  };
}

test("1. only one worker claims a pending checkpoint", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const first = outbox.claimPending("worker-A", 10, 5000);
  const second = outbox.claimPending("worker-B", 10, 5000);

  assert.equal(first.length, 1);
  assert.equal(second.length, 0);
  assert.equal(first[0].workerId, "worker-A");
});

test("2. a worker receives a unique claim token", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const claims = outbox.claimPending("worker-A");

  assert.equal(typeof claims[0].claimToken, "string");
  assert.ok(claims[0].claimToken.length > 10);
});

test("3. another worker cannot renew a claim", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const [claim] = outbox.claimPending("worker-A");

  assert.throws(
    () => outbox.renewClaim(
      claim.requestId,
      claim.revision,
      "worker-B",
      claim.claimToken
    ),
    error => error.code === "CLAIM_NOT_OWNED"
  );
});

test("4. the owning worker can renew an active claim", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const [claim] = outbox.claimPending("worker-A", 1, 5000);

  const renewed = outbox.renewClaim(
    claim.requestId,
    claim.revision,
    "worker-A",
    claim.claimToken,
    10000
  );

  assert.equal(renewed.leaseUntil, now + 10000);
});

test("5. an expired claim can be reclaimed", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const [first] = outbox.claimPending("worker-A", 1, 5000);

  now += 5001;

  const [second] = outbox.claimPending("worker-B", 1, 5000);

  assert.equal(second.workerId, "worker-B");
  assert.notEqual(second.claimToken, first.claimToken);
});

test("6. an expired worker cannot complete a checkpoint", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const [claim] = outbox.claimPending("worker-A", 1, 5000);

  now += 5001;

  const receipt = {
    ...checkpoint(),
    anchorId: "anchor-1",
    anchoredAt: new Date(now).toISOString(),
    proof: "proof"
  };

  assert.throws(
    () => outbox.markAnchoredWithClaim(
      claim.requestId,
      claim.revision,
      "worker-A",
      claim.claimToken,
      receipt
    ),
    error => error.code === "CLAIM_NOT_OWNED"
  );

  assert.equal(
    outbox.get(claim.requestId, claim.revision).status,
    "PENDING"
  );
});

test("7. a claim can be safely released by its owner", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const [claim] = outbox.claimPending("worker-A");

  assert.equal(
    outbox.releaseClaim(
      claim.requestId,
      claim.revision,
      "worker-A",
      claim.claimToken
    ),
    true
  );

  assert.equal(
    outbox.claimPending("worker-B").length,
    1
  );
});

test("8. another worker cannot release an existing claim", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const [claim] = outbox.claimPending("worker-A");

  assert.equal(
    outbox.releaseClaim(
      claim.requestId,
      claim.revision,
      "worker-B",
      claim.claimToken
    ),
    false
  );
});

test("9. claim-aware coordinator anchors successfully", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: provider(),
      workerId: "worker-A"
    });

  const result = await coordinator.anchorPending();

  assert.equal(result.processed, 1);
  assert.equal(result.anchored, 1);
  assert.equal(result.failed, 0);
  assert.equal(
    outbox.get("request-worker-1", 1).status,
    "ANCHORED"
  );
});

test("10. a failed delivery releases its claim and records an attempt", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const failingProvider = {
    async publishCheckpoint() {
      throw new Error("Provider unavailable");
    },
    async getCheckpoint() {
      return null;
    },
    async verifyReceipt() {
      return false;
    }
  };

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: failingProvider,
      workerId: "worker-A"
    });

  const result = await coordinator.anchorPending();
  const saved = outbox.get("request-worker-1", 1);

  assert.equal(result.failed, 1);
  assert.equal(saved.status, "PENDING");
  assert.equal(saved.attempts, 1);
  assert.equal(saved.claimToken, null);
});

test("11. worker executes one explicit batch", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: provider(),
      workerId: "worker-A"
    });

  const worker =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorWorker({
      coordinator
    });

  const result = await worker.runOnce();

  assert.equal(result.workerRun, true);
  assert.equal(result.processed, 1);
  assert.equal(result.anchored, 1);
  assert.equal(worker.running, false);
});

test("12. worker refuses to run after closing", async t => {
  const outbox = setup(t);

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: provider(),
      workerId: "worker-A"
    });

  const worker =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorWorker({
      coordinator
    });

  worker.close();

  await assert.rejects(
    () => worker.runOnce(),
    error => error.code === "WORKER_CLOSED"
  );
});

test("13. invalid lease durations are rejected", t => {
  const outbox = setup(t);

  assert.throws(
    () => outbox.claimPending("worker-A", 1, 100),
    error => error.code === "INVALID_LEASE"
  );
});

test("14. summary reports active worker claims", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  outbox.claimPending("worker-A");

  assert.equal(outbox.summary().activeClaims, 1);
});

console.log("BalaBase audit anchor worker tests registered.");
