
/*
 * BALABASE RECOVERY AUDIT ANCHOR COORDINATOR
 * Durable Worker Claim Integration
 * Version: 1.6.0
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

export class RecoveryAuditAnchorCoordinatorError extends Error {
  constructor(message, code = "ANCHOR_COORDINATOR_ERROR") {
    super(message);
    this.name = "RecoveryAuditAnchorCoordinatorError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuditAnchorCoordinatorError(message, code);
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`Invalid ${label}.`, "INVALID_INPUT");
  }
  return value.trim();
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator {
  constructor(options = {}) {
    const { outbox, provider } = options;

    const requiredOutboxMethods = [
      "enqueue",
      "claimPending",
      "renewClaim",
      "releaseClaim",
      "markAnchoredWithClaim",
      "recordAttemptWithClaim",
      "get"
    ];

    if (!outbox || requiredOutboxMethods.some(
      method => typeof outbox[method] !== "function"
    )) {
      fail("A claim-capable anchor outbox is required.", "INVALID_OUTBOX");
    }

    if (
      !provider ||
      typeof provider.publishCheckpoint !== "function" ||
      typeof provider.getCheckpoint !== "function" ||
      typeof provider.verifyReceipt !== "function"
    ) {
      fail("A compatible external anchor provider is required.",
        "INVALID_PROVIDER");
    }

    this.outbox = outbox;
    this.provider = provider;
    this.workerId = required(
      options.workerId ?? `anchor-worker-${randomUUID()}`,
      "worker ID"
    );
    this.leaseMs = options.leaseMs ?? 30000;

    if (
      !Number.isSafeInteger(this.leaseMs) ||
      this.leaseMs < 1000 ||
      this.leaseMs > 3600000
    ) {
      fail("Invalid worker lease duration.", "INVALID_LEASE");
    }

    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      fail("Coordinator is closed.", "COORDINATOR_CLOSED");
    }
  }

  enqueue(checkpoint) {
    this.ensureOpen();

    return this.outbox.enqueue({
      requestId: checkpoint.requestId,
      revision: checkpoint.revision,
      eventCount: checkpoint.eventCount,
      headHash: checkpoint.headHash,
      snapshotHash: checkpoint.snapshotHash,
      checkpointHash: checkpoint.checkpointHash
    });
  }

  async validateReceipt(receipt, item) {
    if (
      !receipt ||
      receipt.requestId !== item.requestId ||
      receipt.revision !== item.revision ||
      receipt.snapshotHash !== item.snapshotHash ||
      receipt.checkpointHash !== item.checkpointHash ||
      typeof receipt.anchorId !== "string" ||
      !receipt.anchorId.trim() ||
      typeof receipt.anchoredAt !== "string" ||
      !Number.isFinite(Date.parse(receipt.anchoredAt)) ||
      typeof receipt.proof !== "string" ||
      !receipt.proof.trim()
    ) {
      fail("External provider returned a mismatched receipt.",
        "RECEIPT_MISMATCH");
    }

    const verified = await this.provider.verifyReceipt(receipt);

    if (verified !== true) {
      fail("External receipt verification failed.", "PROOF_INVALID");
    }

    return true;
  }

  async anchorPending(options = {}) {
    this.ensureOpen();

    const limit = options.limit ?? 25;

    const claimed = this.outbox.claimPending(
      this.workerId,
      limit,
      this.leaseMs
    );

    const results = [];

    for (const item of claimed) {
      const token = item.claimToken;

      try {
        const receipt = await this.provider.publishCheckpoint({
          requestId: item.requestId,
          revision: item.revision,
          eventCount: item.eventCount,
          headHash: item.headHash,
          snapshotHash: item.snapshotHash,
          checkpointHash: item.checkpointHash
        });

        await this.validateReceipt(receipt, item);

        const saved = this.outbox.markAnchoredWithClaim(
          item.requestId,
          item.revision,
          this.workerId,
          token,
          receipt
        );

        results.push(Object.freeze({
          requestId: item.requestId,
          revision: item.revision,
          anchored: true,
          anchorId: saved.anchorId
        }));
      } catch (error) {
        let released = false;

        try {
          this.outbox.recordAttemptWithClaim(
            item.requestId,
            item.revision,
            this.workerId,
            token,
            error?.message ?? "Unknown provider error"
          );
          released = true;
        } catch {
          // A lost or expired claim must not be modified by this worker.
        }

        results.push(Object.freeze({
          requestId: item.requestId,
          revision: item.revision,
          anchored: false,
          claimReleased: released,
          errorCode: error?.code ?? "ANCHOR_FAILED"
        }));
      }
    }

    return Object.freeze({
      workerId: this.workerId,
      processed: results.length,
      anchored: results.filter(item => item.anchored).length,
      failed: results.filter(item => !item.anchored).length,
      results: Object.freeze(results)
    });
  }

  renew(requestId, revision, claimToken) {
    this.ensureOpen();

    return this.outbox.renewClaim(
      requestId,
      revision,
      this.workerId,
      claimToken,
      this.leaseMs
    );
  }

  async verifyAnchor(requestId, revision) {
    this.ensureOpen();

    const id = required(requestId, "request ID");
    const item = this.outbox.get(id, revision);

    if (!item) {
      return Object.freeze({
        valid: false,
        reason: "OUTBOX_ITEM_NOT_FOUND",
        readOnly: true
      });
    }

    if (item.status !== "ANCHORED") {
      return Object.freeze({
        valid: false,
        reason: "CHECKPOINT_NOT_ANCHORED",
        readOnly: true
      });
    }

    const receipt = await this.provider.getCheckpoint({
      requestId: id,
      revision
    });

    if (!receipt) {
      return Object.freeze({
        valid: false,
        reason: "EXTERNAL_ANCHOR_NOT_FOUND",
        readOnly: true
      });
    }

    const matches =
      receipt.requestId === item.requestId &&
      receipt.revision === item.revision &&
      receipt.snapshotHash === item.snapshotHash &&
      receipt.checkpointHash === item.checkpointHash &&
      receipt.anchorId === item.anchorId;

    if (!matches) {
      return Object.freeze({
        valid: false,
        reason: "EXTERNAL_ANCHOR_MISMATCH",
        readOnly: true
      });
    }

    const proofValid = await this.provider.verifyReceipt(receipt);

    return Object.freeze({
      valid: proofValid === true,
      reason: proofValid === true
        ? "EXTERNAL_ANCHOR_VERIFIED"
        : "EXTERNAL_PROOF_INVALID",
      requestId: id,
      revision,
      anchorId: item.anchorId,
      readOnly: true
    });
  }

  close() {
    this.closed = true;
    return { success: true };
  }
}
