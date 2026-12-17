
/*
 * BALABASE AUDIT ANCHOR RETRY INTEGRATION TESTS
 * Version: 2.3.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DatabaseShardMigrationRecoveryAuditAnchorTargetedOutbox
} from "./database-shard-migration-recovery-audit-anchor-targeted-outbox.js";

import {
  DatabaseShardMigrationRecoveryAuditAnchorTargetedCoordinator
} from "./database-shard-migration-recovery-audit-anchor-targeted-coordinator.js";

import {
  DatabaseShardMigrationAuditAnchorRetryStore
} from "./database-shard-migration-audit-anchor-retry-store.js";

import {
  DatabaseShardMigrationAuditAnchorRetryManager
} from "./database-shard-migration-audit-anchor-retry-manager.js";

import {
  DatabaseShardMigrationAuditAnchorRetryIntegration
} from "./database-shard-migration-audit-anchor-retry-integration.js";

function checkpoint(requestId, revision = 1) {
  return {
    requestId,
    revision,
    eventCount: 3,
    headHash: "a".repeat(64),
    snapshotHash: "b".repeat(64),
    checkpointHash: "c".repeat(64)
  };
}

function makeProvider(options = {}) {
  const remote = new Map();

  return {
    async publishCheckpoint(input) {
      if (options.fail) {
        throw new Error("Test provider unavailable.");
      }

      const receipt = {
        ...input,
        anchorId: `anchor-${input.requestId}-${input.revision}`,
        anchoredAt: new Date().toISOString(),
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

function setup(t, providerOptions = {}) {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-retry-integration-")
  );

  let now = 1000000;
  const clock = () => now;

  const outbox =
    new DatabaseShardMigrationRecoveryAuditAnchorTargetedOutbox({
      databasePath: path.join(directory, "outbox.sqlite"),
      clock
    });

  const retryStore =
    new DatabaseShardMigrationAuditAnchorRetryStore({
      databasePath: path.join(directory, "retries.sqlite"),
      clock
    });

  const retryManager =
    new DatabaseShardMigrationAuditAnchorRetryManager({
      store: retryStore,
      clock,
      workerId: "retry-worker",
      maxAttempts: 4,
      baseDelayMs: 1000,
      maxDelayMs: 10000,
      jitterRatio: 0,
      random: () => 0.5,
      leaseMs: 5000
    });

  const coordinator =
    new DatabaseShardMigrationRecoveryAuditAnchorTargetedCoordinator({
      outbox,
      provider: makeProvider(providerOptions),
      workerId: "anchor-worker",
      leaseMs: 5000
    });

  const integration =
    new DatabaseShardMigrationAuditAnchorRetryIntegration({
      retryManager,
      coordinator
    });

  t.after(() => {
    integration.close();
    coordinator.close();
    retryManager.close();
    retryStore.close();
    outbox.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return {
    outbox,
    retryStore,
    retryManager,
    coordinator,
    integration,
    advanceTime(milliseconds) {
      now += milliseconds;
    }
  };
}

test("1. retry integration anchors only the requested checkpoint", async t => {
  const state = setup(t);

  state.coordinator.enqueue(checkpoint("request-A"));
  state.coordinator.enqueue(checkpoint("request-B"));

  state.integration.schedule("request-B", 1);

  const result = await state.integration.runOnce();

  assert.equal(result.processed, 1);
  assert.equal(result.completed, 1);
  assert.equal(result.failed, 0);

  assert.equal(
    state.outbox.get("request-A", 1).status,
    "PENDING"
  );

  assert.equal(
    state.outbox.get("request-B", 1).status,
    "ANCHORED"
  );

  assert.equal(
    state.retryManager.get("request-B", 1).status,
    "COMPLETED"
  );
});

test("2. failed delivery is returned to the durable retry schedule", async t => {
  const state = setup(t, { fail: true });

  state.coordinator.enqueue(checkpoint("request-failure"));
  state.integration.schedule("request-failure", 1);

  const result = await state.integration.runOnce();

  assert.equal(result.processed, 1);
  assert.equal(result.completed, 0);
  assert.equal(result.failed, 1);

  const retry = state.retryManager.get("request-failure", 1);

  assert.equal(retry.status, "SCHEDULED");
  assert.equal(retry.attempts, 1);
  assert.ok(retry.lastError);
});

test("3. scheduling a missing checkpoint is rejected", t => {
  const state = setup(t);

  assert.throws(
    () => state.integration.schedule("missing-request", 1),
    error => error.code === "CHECKPOINT_NOT_FOUND"
  );
});

test("4. scheduling an already anchored checkpoint is rejected", async t => {
  const state = setup(t);

  state.coordinator.enqueue(checkpoint("request-anchored"));

  const anchored = await state.coordinator.anchorSpecific(
    "request-anchored",
    1
  );

  assert.equal(anchored.anchored, true);

  assert.throws(
    () => state.integration.schedule("request-anchored", 1),
    error => error.code === "CHECKPOINT_NOT_PENDING"
  );
});

test("5. invalid retry batch limits are rejected", async t => {
  const state = setup(t);

  await assert.rejects(
    () => state.integration.runOnce({ limit: 0 }),
    error => error.code === "INVALID_LIMIT"
  );
});

test("6. retry integration refuses work after closing", async t => {
  const state = setup(t);

  state.integration.close();

  await assert.rejects(
    () => state.integration.runOnce(),
    error => error.code === "INTEGRATION_CLOSED"
  );
});

console.log("BalaBase retry integration tests registered.");
