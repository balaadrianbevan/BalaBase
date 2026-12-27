
/*
 * BALABASE DATABASE SHARD MIGRATION RECONCILIATION POLICY
 * Module: Evidence-Based Reconciliation Decision Gate
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * This module evaluates evidence for human review.
 *
 * It does not:
 * - Update migration history.
 * - Replay a migration.
 * - Delete source or destination records.
 * - Change shard routing.
 * - Authorize automatic recovery.
 */

export class DatabaseShardMigrationReconciliationPolicyError
  extends Error {
  constructor(
    message,
    code = "RECONCILIATION_POLICY_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationReconciliationPolicyError";
    this.code = code;
  }
}

function validId(value) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= 256
  );
}

function validToken(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function result(
  recommendation,
  reason,
  details = {}
) {
  return Object.freeze({
    recommendation,
    reason,
    details: Object.freeze(details),

    assessmentOnly: true,
    humanReviewRequired: true,
    statusTransitionAllowed: false,
    automaticRecoveryAuthorized: false,
    retryAuthorized: false,
    deletionAuthorized: false,
    routingChangeAuthorized: false,
    recordsModified: false,
    routingChanged: false
  });
}

export function assessMigrationReconciliation(input = {}) {
  const {
    history,
    evidence,
    completionReceipt,
    executorQuiescenceVerified,
    routingStateVerified
  } = input;

  if (!history || !evidence) {
    throw new DatabaseShardMigrationReconciliationPolicyError(
      "Migration history and recovery evidence are required.",
      "EVIDENCE_REQUIRED"
    );
  }

  if (
    !validId(history.planId) ||
    !validId(history.userId) ||
    !validId(history.projectId)
  ) {
    throw new DatabaseShardMigrationReconciliationPolicyError(
      "Migration identity is incomplete.",
      "INVALID_MIGRATION_IDENTITY"
    );
  }

  const token =
    history.metadata?.executionFencingToken;

  if (
    completionReceipt &&
    (
      completionReceipt.planId !== history.planId ||
      completionReceipt.ownerId !== history.userId ||
      !validToken(completionReceipt.fencingToken)
    )
  ) {
    return result(
      "MANUAL_REVIEW_REQUIRED",
      "Completion receipt identity does not match migration history."
    );
  }

  if (
    completionReceipt &&
    validToken(token) &&
    completionReceipt.fencingToken !== token
  ) {
    return result(
      "MANUAL_REVIEW_REQUIRED",
      "Completion receipt fencing token does not match migration history."
    );
  }

  if (evidence.outcome === "INCONSISTENT") {
    return result(
      "DATA_INCONSISTENCY_DETECTED",
      "Shard evidence conflicts with migration history. Preserve both shards and investigate."
    );
  }

  if (evidence.outcome === "SOURCE_ONLY") {
    return result(
      "SOURCE_ONLY_REVIEW_REQUIRED",
      "The source matches recorded evidence but the destination is unavailable."
    );
  }

  if (evidence.outcome !== "VERIFIED_COPY") {
    return result(
      "INSUFFICIENT_EVIDENCE",
      "The available evidence cannot establish a safe reconciliation decision."
    );
  }

  if (
    evidence.assessmentOnly !== true ||
    evidence.recordsModified !== false ||
    evidence.routingChanged !== false
  ) {
    return result(
      "MANUAL_REVIEW_REQUIRED",
      "Evidence does not satisfy the read-only assessment contract."
    );
  }

  if (!completionReceipt) {
    return result(
      "COMPLETION_RECEIPT_REQUIRED",
      "A durable completion receipt has not been supplied."
    );
  }

  if (
    completionReceipt.outcomeStatus !==
      "EXECUTION_RETURNED" ||
    completionReceipt.outcome?.status !==
      "EXECUTION_RETURNED"
  ) {
    return result(
      "MANUAL_REVIEW_REQUIRED",
      "The durable execution receipt does not confirm a returned execution."
    );
  }

  if (!validToken(token)) {
    return result(
      "MANUAL_REVIEW_REQUIRED",
      "Migration history has no valid execution fencing token."
    );
  }

  if (executorQuiescenceVerified !== true) {
    return result(
      "EXECUTOR_QUIESCENCE_REQUIRED",
      "The system has not independently verified that the executor is stopped."
    );
  }

  if (routingStateVerified !== true) {
    return result(
      "ROUTING_VERIFICATION_REQUIRED",
      "The current routing state has not been independently verified."
    );
  }

  return result(
    "ELIGIBLE_FOR_MANUAL_REVIEW",
    "Evidence, durable completion receipt, executor quiescence and routing verification are present. A separately authorized human review is still required.",
    {
      planId: history.planId,
      projectId: history.projectId,
      fencingToken: token,
      evidenceOutcome: evidence.outcome,
      completionOutcome: completionReceipt.outcomeStatus,
      executorQuiescenceVerified: true,
      routingStateVerified: true
    }
  );
}
