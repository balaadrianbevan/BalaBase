
/*
 * BALABASE TARGETED AUDIT ANCHOR COORDINATOR
 * Version: 2.3.0
 * FOR THE GLORY OF YAHUAH
 *
 * Anchors only the requested checkpoint revision.
 */

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator
} from "./database-shard-migration-recovery-authorization-audit-anchor-coordinator.js";

export class TargetedAuditAnchorCoordinatorError extends Error {
  constructor(message, code = "TARGETED_COORDINATOR_ERROR") {
    super(message);
    this.name = "TargetedAuditAnchorCoordinatorError";
    this.code = code;
  }
}

export class DatabaseShardMigrationRecoveryAuditAnchorTargetedCoordinator
  extends DatabaseShardMigrationRecoveryAuthorizationAuditAnchorCoordinator {

  constructor(options = {}) {
    super(options);

    if (
      typeof this.outbox.claimSpecific !== "function"
    ) {
      throw new TargetedAuditAnchorCoordinatorError(
        "An outbox supporting specific claims is required.",
        "TARGETED_CLAIM_UNAVAILABLE"
      );
    }
  }

  async anchorSpecific(requestId, revision) {
    this.ensureOpen();

    const id = String(requestId ?? "").trim();

    if (!id) {
      throw new TargetedAuditAnchorCoordinatorError(
        "A request ID is required.",
        "INVALID_REQUEST_ID"
      );
    }

    if (!Number.isSafeInteger(revision) || revision < 1) {
      throw new TargetedAuditAnchorCoordinatorError(
        "A valid revision is required.",
        "INVALID_REVISION"
      );
    }

    const item = this.outbox.claimSpecific(
      this.workerId,
      id,
      revision,
      this.leaseMs
    );

    if (!item) {
      const existing = this.outbox.get(id, revision);

      if (existing?.status === "ANCHORED") {
        const verification = await this.verifyAnchor(id, revision);

        return Object.freeze({
          requestId: id,
          revision,
          anchored: verification.valid,
          alreadyAnchored: verification.valid,
          skipped: !verification.valid,
          reason: verification.reason
        });
      }

      return Object.freeze({
        requestId: id,
        revision,
        anchored: false,
        skipped: true,
        reason: existing
          ? "CHECKPOINT_NOT_AVAILABLE"
          : "CHECKPOINT_NOT_FOUND"
      });
    }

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

      return Object.freeze({
        requestId: id,
        revision,
        anchored: true,
        skipped: false,
        anchorId: saved.anchorId
      });

    } catch (error) {
      let claimReleased = false;

      try {
        this.outbox.recordAttemptWithClaim(
          item.requestId,
          item.revision,
          this.workerId,
          token,
          error?.message ?? "Unknown provider error"
        );

        claimReleased = true;
      } catch {
        // An expired or lost claim cannot be modified.
      }

      return Object.freeze({
        requestId: id,
        revision,
        anchored: false,
        skipped: false,
        claimReleased,
        errorCode: error?.code ?? "ANCHOR_FAILED"
      });
    }
  }
}
