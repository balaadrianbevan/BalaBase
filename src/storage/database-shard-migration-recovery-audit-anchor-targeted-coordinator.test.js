
/*
 * BALABASE TARGETED AUDIT ANCHOR COORDINATOR TESTS
 * Version: 2.4.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryAuditAnchorTargetedCoordinator
} from "./database-shard-migration-recovery-audit-anchor-targeted-coordinator.js";

function createFixture(options = {}) {
  const item = {
    requestId: "request-001",
    revision: 1,
    eventCount: 3,
    headHash: "head-hash",
    snapshotHash: "snapshot-hash",
    checkpointHash: "checkpoint-hash",
    claimToken: "claim-token"
  };

  const receipt = {
    requestId: item.requestId,
    revision: item.revision,
    snapshotHash: item.snapshotHash,
    checkpointHash: item.checkpointHash,
    anchorId: "anchor-001",
    anchoredAt: "2026-12-17T10:00:00.000Z",
    proof: "valid-proof"
  };

  const state = {
    published: 0,
    saved: 0,
    failed: 0,
    lastReceipt: null
  };

  const outbox = {
    // Required by the parent coordinator.
    enqueue() {
      return item;
    },

    // Required claim-management interface.
    claimPending() {
      return [];
    },

    renewClaim() {
      return true;
    },

    releaseClaim() {
      return true;
    },

    // Targeted claim operation.
    claimSpecific() {
      return item;
    },

    get() {
      return null;
    },

    markAnchoredWithClaim(
      requestId,
      revision,
      workerId,
      token,
      savedReceipt
    ) {
      assert.equal(requestId, item.requestId);
      assert.equal(revision, item.revision);
      assert.equal(token, item.claimToken);

      state.saved += 1;
      state.lastReceipt = savedReceipt;

      return {
        anchorId: savedReceipt.anchorId
      };
    },

    recordAttemptWithClaim() {
      state.failed += 1;
      return true;
    }
  };

  const provider = {
    async getCheckpoint() {
      if (options.lookupError) {
        throw new Error("Provider lookup unavailable");
      }

      return options.existingReceipt ?? null;
    },

    async publishCheckpoint() {
      state.published += 1;

      if (options.publishError) {
        throw new Error("Provider publication failed");
      }

      return receipt;
    },

    async verifyReceipt() {
      return options.invalidProof !== true;
    }
  };

  const coordinator =
    new DatabaseShardMigrationRecoveryAuditAnchorTargetedCoordinator({
      outbox,
      provider,
      workerId: "test-worker",
      leaseMs: 30000
    });

  return {
    coordinator,
    state,
    receipt
  };
}

test(
  "reconciles an existing valid checkpoint without republishing",
  async () => {
    const fixture = createFixture({
      existingReceipt: {
        requestId: "request-001",
        revision: 1,
        snapshotHash: "snapshot-hash",
        checkpointHash: "checkpoint-hash",
        anchorId: "anchor-existing",
        anchoredAt: "2026-12-17T10:00:00.000Z",
        proof: "valid-proof"
      }
    });

    const result = await fixture.coordinator.anchorSpecific(
      "request-001",
      1
    );

    assert.equal(result.anchored, true);
    assert.equal(result.reconciled, true);
    assert.equal(fixture.state.published, 0);
    assert.equal(fixture.state.saved, 1);
    assert.equal(fixture.state.failed, 0);
  }
);

test(
  "publishes when the provider has no existing checkpoint",
  async () => {
    const fixture = createFixture();

    const result = await fixture.coordinator.anchorSpecific(
      "request-001",
      1
    );

    assert.equal(result.anchored, true);
    assert.equal(result.reconciled, false);
    assert.equal(fixture.state.published, 1);
    assert.equal(fixture.state.saved, 1);
    assert.equal(fixture.state.failed, 0);
  }
);

test(
  "does not publish when provider lookup fails",
  async () => {
    const fixture = createFixture({
      lookupError: true
    });

    const result = await fixture.coordinator.anchorSpecific(
      "request-001",
      1
    );

    assert.equal(result.anchored, false);
    assert.equal(fixture.state.published, 0);
    assert.equal(fixture.state.saved, 0);
    assert.equal(fixture.state.failed, 1);
  }
);

test(
  "rejects an existing checkpoint with an invalid proof",
  async () => {
    const fixture = createFixture({
      existingReceipt: {
        requestId: "request-001",
        revision: 1,
        snapshotHash: "snapshot-hash",
        checkpointHash: "checkpoint-hash",
        anchorId: "anchor-existing",
        anchoredAt: "2026-12-17T10:00:00.000Z",
        proof: "invalid-proof"
      },
      invalidProof: true
    });

    const result = await fixture.coordinator.anchorSpecific(
      "request-001",
      1
    );

    assert.equal(result.anchored, false);
    assert.equal(fixture.state.published, 0);
    assert.equal(fixture.state.saved, 0);
    assert.equal(fixture.state.failed, 1);
  }
);

test(
  "rejects invalid request IDs and revisions",
  async () => {
    const fixture = createFixture();

    await assert.rejects(
      fixture.coordinator.anchorSpecific("", 1),
      { code: "INVALID_REQUEST_ID" }
    );

    await assert.rejects(
      fixture.coordinator.anchorSpecific("request-001", 0),
      { code: "INVALID_REVISION" }
    );
  }
);
