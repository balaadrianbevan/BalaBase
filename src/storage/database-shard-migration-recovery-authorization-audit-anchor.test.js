
/*
 * BALABASE RECOVERY AUDIT EXTERNAL ANCHOR TESTS
 * Version: 1.5.0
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
  DatabaseShardMigrationRecoveryAuthorizationAuditAnchorMonitor
} from "./database-shard-migration-recovery-authorization-audit-anchor-monitor.js";

function setup(t) {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-anchor-tests-")
  );

  const outbox =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorOutbox({
      databasePath: path.join(directory, "outbox.sqlite")
    });

  t.after(() => {
    outbox.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return outbox;
}

function checkpoint(overrides = {}) {
  return {
    requestId: "request-1",
    revision: 1,
    eventCount: 3,
    headHash: "a".repeat(64),
    snapshotHash: "b".repeat(64),
    checkpointHash: "c".repeat(64),
    ...overrides
  };
}

function makeProvider() {
  const remote = new Map();

  return {
    async publishCheckpoint(input) {
      const receipt = {
        ...input,
        anchorId: `external-${input.requestId}-${input.revision}`,
        anchoredAt: new Date().toISOString(),
        proof: `test-proof-${input.checkpointHash}`
      };

      remote.set(`${input.requestId}:${input.revision}`, receipt);
      return receipt;
    },

    async getCheckpoint(input) {
      return remote.get(`${input.requestId}:${input.revision}`) ?? null;
    },

    async verifyReceipt(receipt) {
      return typeof receipt.proof === "string" &&
        receipt.proof === `test-proof-${receipt.checkpointHash}`;
    }
  };
}

test("1. adds a checkpoint to the pending outbox", t => {
  const outbox = setup(t);
  const saved = outbox.enqueue(checkpoint());

  assert.equal(saved.status, "PENDING");
  assert.equal(outbox.summary().pending, 1);
});

test("2. identical checkpoint enqueue is idempotent", t => {
  const outbox = setup(t);

  outbox.enqueue(checkpoint());
  const second = outbox.enqueue(checkpoint());

  assert.equal(second.status, "PENDING");
  assert.equal(outbox.summary().total, 1);
});

test("3. rejects a conflicting checkpoint revision", t => {
  const outbox = setup(t);

  outbox.enqueue(checkpoint());

  assert.throws(
    () => outbox.enqueue(checkpoint({
      snapshotHash: "d".repeat(64)
    })),
    error => error.code === "OUTBOX_ITEM_CONFLICT"
  );
});

test("4. records failed delivery attempts", t => {
  const outbox = setup(t);

  outbox.enqueue(checkpoint());
  outbox.recordAttempt("request-1", 1, "Provider unavailable");

  const item = outbox.get("request-1", 1);

  assert.equal(item.attempts, 1);
  assert.equal(item.lastError, "Provider unavailable");
  assert.equal(item.status, "PENDING");
});

test("5. anchors pending checkpoints using a provider", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: makeProvider()
    });

  const result = await coordinator.anchorPending();

  assert.equal(result.processed, 1);
  assert.equal(result.anchored, 1);
  assert.equal(result.failed, 0);
  assert.equal(outbox.get("request-1", 1).status, "ANCHORED");
});

test("6. verifies an externally anchored checkpoint", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: makeProvider()
    });

  await coordinator.anchorPending();

  const result = await coordinator.verifyAnchor("request-1", 1);

  assert.equal(result.valid, true);
  assert.equal(result.reason, "EXTERNAL_ANCHOR_VERIFIED");
  assert.equal(result.readOnly, true);
});

test("7. leaves failed external deliveries pending", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const provider = {
    async publishCheckpoint() {
      throw new Error("External service unavailable");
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
      provider
    });

  const result = await coordinator.anchorPending();

  assert.equal(result.failed, 1);
  assert.equal(outbox.get("request-1", 1).status, "PENDING");
  assert.equal(outbox.get("request-1", 1).attempts, 1);
});

test("8. rejects a mismatched external receipt", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const provider = {
    async publishCheckpoint(input) {
      return {
        ...input,
        checkpointHash: "f".repeat(64),
        anchorId: "external-1",
        anchoredAt: new Date().toISOString(),
        proof: "proof"
      };
    },
    async getCheckpoint() {
      return null;
    },
    async verifyReceipt() {
      return true;
    }
  };

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider
    });

  const result = await coordinator.anchorPending();

  assert.equal(result.failed, 1);
  assert.equal(outbox.get("request-1", 1).status, "PENDING");
});

test("9. monitor reports pending checkpoints", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const monitor =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorMonitor({
      outbox
    });

  const result = monitor.inspect();

  assert.equal(result.status, "ANCHORING_PENDING");
  assert.equal(result.pending, 1);
  assert.equal(result.healthy, false);
});

test("10. monitor reports healthy after anchoring", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: makeProvider()
    });

  await coordinator.anchorPending();

  const monitor =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorMonitor({
      outbox
    });

  const result = monitor.inspect();

  assert.equal(result.status, "HEALTHY");
  assert.equal(result.anchored, 1);
  assert.equal(result.pending, 0);
});

test("11. monitor inspects an individual request", t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const monitor =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorMonitor({
      outbox
    });

  const result = monitor.inspectRequest("request-1");

  assert.equal(result.requestId, "request-1");
  assert.equal(result.status, "ANCHORING_PENDING");
  assert.equal(result.latestRevision, 1);
});

test("12. anchor verification does not authorize recovery actions", async t => {
  const outbox = setup(t);
  outbox.enqueue(checkpoint());

  const coordinator =
    new DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator({
      outbox,
      provider: makeProvider()
    });

  await coordinator.anchorPending();

  const result = await coordinator.verifyAnchor("request-1", 1);

  assert.equal(result.valid, true);
  assert.equal(result.readOnly, true);
  assert.equal("migrationExecutionAuthorized" in result, false);
  assert.equal("sourceDeletionAuthorized" in result, false);
  assert.equal("routingChangeAuthorized" in result, false);
});
