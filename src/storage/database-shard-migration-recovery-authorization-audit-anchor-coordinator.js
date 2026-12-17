
/*
 * BALABASE RECOVERY AUDIT EXTERNAL ANCHOR COORDINATOR
 * Version: 1.5.0
 * FOR THE GLORY OF YAHUAH
 */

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

function validHash(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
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

    if (
      !outbox ||
      typeof outbox.enqueue !== "function" ||
      typeof outbox.listPending !== "function" ||
      typeof outbox.markAnchored !== "function" ||
      typeof outbox.recordAttempt !== "function"
    ) {
      fail("A compatible anchor outbox is required.", "INVALID_OUTBOX");
    }

    if (
      !provider ||
      typeof provider.publishCheckpoint !== "function" ||
      typeof provider.getCheckpoint !== "function" ||
      typeof provider.verifyReceipt !== "function"
    ) {
      fail(
        "An external anchor provider with publish, retrieve, and verification methods is required.",
        "INVALID_PROVIDER"
      );
    }

    this.outbox = outbox;
    this.provider = provider;
    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) fail("Coordinator is closed.", "COORDINATOR_CLOSED");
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

  validateReceipt(receipt, item) {
    if (
      !receipt ||
      receipt.requestId !== item.requestId ||
      receipt.revision !== item.revision ||
      receipt.snapshotHash !== item.snapshotHash ||
      receipt.checkpointHash !== item.checkpointHash ||
      typeof receipt.anchorId !== "string" ||
      !receipt.anchorId.trim() ||
      typeof receipt.anchoredAt !== "string" ||
      !Number.isFinite(Date.parse(receipt.anchoredAt))
    ) {
      fail("External provider returned a mismatched receipt.", "RECEIPT_MISMATCH");
    }

    if (
      typeof receipt.proof !== "string" ||
      !receipt.proof.trim()
    ) {
      fail("The provider receipt has no proof.", "PROOF_MISSING");
    }

    const verified = this.provider.verifyReceipt(receipt);

    if (verified && typeof verified.then === "function") {
      return verified.then(value => {
        if (value !== true) {
          fail("External receipt verification failed.", "PROOF_INVALID");
        }
        return true;
      });
    }

    if (verified !== true) {
      fail("External receipt verification failed.", "PROOF_INVALID");
    }

    return true;
  }

  async anchorPending(options = {}) {
    this.ensureOpen();

    const limit = options.limit ?? 25;
    const pending = this.outbox.listPending(limit);
    const results = [];

    for (const item of pending) {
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

        const saved = this.outbox.markAnchored(
          item.requestId,
          item.revision,
          receipt
        );

        results.push(Object.freeze({
          requestId: item.requestId,
          revision: item.revision,
          anchored: true,
          anchorId: saved.anchorId
        }));
      } catch (error) {
        try {
          this.outbox.recordAttempt(
            item.requestId,
            item.revision,
            error?.message ?? "Unknown provider error"
          );
        } catch {}

        results.push(Object.freeze({
          requestId: item.requestId,
          revision: item.revision,
          anchored: false,
          errorCode: error?.code ?? "ANCHOR_FAILED"
        }));
      }
    }

    return Object.freeze({
      processed: results.length,
      anchored: results.filter(item => item.anchored).length,
      failed: results.filter(item => !item.anchored).length,
      results: Object.freeze(results)
    });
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
