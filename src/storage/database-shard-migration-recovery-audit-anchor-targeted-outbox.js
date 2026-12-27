
/*
 * BALABASE TARGETED AUDIT ANCHOR OUTBOX
 * Version: 2.3.0
 * FOR THE GLORY OF YAHUAH
 *
 * Adds request-specific claims without changing the existing outbox.
 */

import { randomUUID } from "node:crypto";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditAnchorOutbox
} from "./database-shard-migration-recovery-authorization-audit-anchor-outbox.js";

export class TargetedAuditAnchorOutboxError extends Error {
  constructor(message, code = "TARGETED_OUTBOX_ERROR") {
    super(message);
    this.name = "TargetedAuditAnchorOutboxError";
    this.code = code;
  }
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TargetedAuditAnchorOutboxError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value.trim();
}

export class DatabaseShardMigrationRecoveryAuditAnchorTargetedOutbox
  extends DatabaseShardMigrationRecoveryAuthorizationAuditAnchorOutbox {

  claimSpecific(
    workerId,
    requestId,
    revision,
    leaseMs = 30000
  ) {
    this.ensureOpen();

    const worker = required(workerId, "worker ID");
    const id = required(requestId, "request ID");

    if (!Number.isSafeInteger(revision) || revision < 1) {
      throw new TargetedAuditAnchorOutboxError(
        "Invalid revision.",
        "INVALID_REVISION"
      );
    }

    if (
      !Number.isSafeInteger(leaseMs) ||
      leaseMs < 1000 ||
      leaseMs > 3600000
    ) {
      throw new TargetedAuditAnchorOutboxError(
        "Invalid lease duration.",
        "INVALID_LEASE"
      );
    }

    const now = this.now();
    const leaseUntil = now + leaseMs;

    if (!Number.isSafeInteger(leaseUntil)) {
      throw new TargetedAuditAnchorOutboxError(
        "Lease timestamp is invalid.",
        "INVALID_TIMESTAMP"
      );
    }

    const token = randomUUID();
    let transactionStarted = false;

    try {
      this.database.exec("BEGIN IMMEDIATE");
      transactionStarted = true;

      const result = this.database.prepare(`
        UPDATE recovery_audit_anchor_outbox
        SET worker_id = ?,
            claim_token = ?,
            lease_until = ?,
            updated_at = ?
        WHERE request_id = ?
          AND revision = ?
          AND status = 'PENDING'
          AND (
            claim_token IS NULL
            OR lease_until IS NULL
            OR lease_until <= ?
          )
      `).run(
        worker,
        token,
        leaseUntil,
        new Date(now).toISOString(),
        id,
        revision,
        now
      );

      if (Number(result.changes) !== 1) {
        this.database.exec("COMMIT");
        transactionStarted = false;
        return null;
      }

      this.database.exec("COMMIT");
      transactionStarted = false;

      return this.get(id, revision);

    } catch (error) {
      if (transactionStarted) {
        this.database.exec("ROLLBACK");
      }

      throw error;
    }
  }
}
