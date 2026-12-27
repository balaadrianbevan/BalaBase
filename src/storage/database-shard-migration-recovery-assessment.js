
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY ASSESSMENT
 * Module: Read-only Recovery Assessment Orchestration
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Authenticated owner and project isolation.
 * - Persistent assessment claims.
 * - Append-only recovery audit events.
 * - Checks active execution ownership.
 * - Read-only shard inspection.
 * - No automatic retries or migration replay.
 * - No source deletion.
 * - No routing changes.
 */

import {
  classifyMigrationEvidence
} from "./database-shard-migration-recovery-evidence.js";

export class DatabaseShardMigrationRecoveryAssessmentError
  extends Error {
  constructor(
    message,
    code = "RECOVERY_ASSESSMENT_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationRecoveryAssessmentError";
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

function safeSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    return null;
  }

  return Object.freeze({
    shardId: snapshot.shardId ?? null,
    available: snapshot.available === true,
    complete: snapshot.complete === true,
    collectionCount: snapshot.collectionCount ?? null,
    recordCount: snapshot.recordCount ?? null,
    orphanRecordCount:
      snapshot.orphanRecordCount ?? null,
    checksum: snapshot.checksum ?? null
  });
}

export class DatabaseShardMigrationRecoveryAssessment {
  constructor(options = {}) {
    const {
      historyStore,
      storageInspector,
      executionCoordinator,
      classifier = classifyMigrationEvidence,
      leaseMs
    } = options;

    if (
      !historyStore ||
      typeof historyStore.getByPlanId !== "function" ||
      typeof historyStore.claimRecoveryAssessment !== "function" ||
      typeof historyStore.recordRecoveryEvent !== "function" ||
      typeof historyStore.releaseRecoveryAssessment !== "function"
    ) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "A compatible persistent history store is required.",
        "INVALID_HISTORY_STORE"
      );
    }

    if (
      !storageInspector ||
      typeof storageInspector.inspectMigration !== "function"
    ) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "A read-only storage inspector is required.",
        "INVALID_STORAGE_INSPECTOR"
      );
    }

    if (
      !executionCoordinator ||
      typeof executionCoordinator.getClaim !== "function" ||
      typeof executionCoordinator.getCompletion !== "function"
    ) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "A compatible execution coordinator is required.",
        "INVALID_EXECUTION_COORDINATOR"
      );
    }

    if (typeof classifier !== "function") {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "A valid evidence classifier is required.",
        "INVALID_EVIDENCE_CLASSIFIER"
      );
    }

    if (
      leaseMs !== undefined &&
      (
        !Number.isSafeInteger(leaseMs) ||
        leaseMs < 5000 ||
        leaseMs > 300000
      )
    ) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "Recovery assessment lease must be between 5000 and 300000 milliseconds.",
        "INVALID_LEASE"
      );
    }

    this.historyStore = historyStore;
    this.storageInspector = storageInspector;
    this.executionCoordinator = executionCoordinator;
    this.classifier = classifier;
    this.leaseMs = leaseMs;
    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "Recovery assessment service is closed.",
        "ASSESSMENT_SERVICE_CLOSED"
      );
    }

    if (
      this.historyStore.closed === true ||
      this.storageInspector.closed === true ||
      this.executionCoordinator.closed === true
    ) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "A required recovery dependency is closed.",
        "DEPENDENCY_CLOSED"
      );
    }
  }

  validateIdentity(input) {
    if (!input || typeof input !== "object") {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "Assessment input is required.",
        "INVALID_INPUT"
      );
    }

    for (const [value, label] of [
      [input.planId, "plan ID"],
      [input.userId, "user ID"],
      [input.actorId, "actor ID"]
    ]) {
      if (!validId(value)) {
        throw new DatabaseShardMigrationRecoveryAssessmentError(
          `A valid ${label} is required.`,
          "INVALID_IDENTITY"
        );
      }
    }

    return {
      planId: input.planId.trim(),
      userId: input.userId.trim(),
      actorId: input.actorId.trim()
    };
  }

  recordEvent(identity, projectId, eventType, details = {}) {
    return this.historyStore.recordRecoveryEvent(
      identity.planId,
      identity.userId,
      projectId,
      identity.actorId,
      eventType,
      details
    );
  }

  getExecutionEvidence(planId, history) {
    const activeClaim =
      this.executionCoordinator.getClaim(planId);

    const token =
      history.metadata?.executionFencingToken;

    let completionReceipt = null;

    if (
      Number.isSafeInteger(token) &&
      token > 0
    ) {
      completionReceipt =
        this.executionCoordinator.getCompletion(
          planId,
          token
        );
    }

    return {
      activeClaim,
      completionReceipt
    };
  }

  async assess(input = {}) {
    this.ensureOpen();

    const identity = this.validateIdentity(input);

    const history = this.historyStore.getByPlanId(
      identity.planId,
      identity.userId
    );

    if (!history) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "Migration history was not found for this user.",
        "HISTORY_NOT_FOUND"
      );
    }

    const projectId = history.projectId;

    if (!validId(projectId)) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "Migration history has an invalid project identity.",
        "INVALID_HISTORY_PROJECT"
      );
    }

    if (
      ![
        "RUNNING",
        "FAILED",
        "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
      ].includes(history.status)
    ) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "This migration is not eligible for recovery assessment.",
        "RECOVERY_NOT_ELIGIBLE"
      );
    }

    const claimResult =
      this.historyStore.claimRecoveryAssessment(
        identity.planId,
        identity.userId,
        projectId,
        identity.actorId,
        this.leaseMs === undefined
          ? {}
          : { leaseMs: this.leaseMs }
      );

    const claim = claimResult?.claim;

    if (
      !claim ||
      !validId(claim.claimId) ||
      claim.planId !== identity.planId ||
      claim.userId !== identity.userId ||
      claim.projectId !== projectId
    ) {
      throw new DatabaseShardMigrationRecoveryAssessmentError(
        "A valid persistent assessment claim was not returned.",
        "INVALID_RECOVERY_CLAIM"
      );
    }

    let releaseRequired = true;

    try {
      this.ensureOpen();

      const executionBefore =
        this.getExecutionEvidence(
          identity.planId,
          history
        );

      if (executionBefore.activeClaim) {
        this.recordEvent(
          identity,
          projectId,
          "MANUAL_INTERVENTION_REQUIRED",
          {
            reason: "ACTIVE_EXECUTION_CLAIM",
            fencingToken:
              executionBefore.activeClaim.fencingToken,
            assessmentOnly: true
          }
        );

        return Object.freeze({
          planId: identity.planId,
          projectId,
          outcome: "UNKNOWN",
          reason:
            "An active execution claim still exists. Assessment cannot establish that the executor has stopped.",
          assessmentOnly: true,
          executionClaimActive: true,
          completionReceipt:
            executionBefore.completionReceipt,
          inspection: null,
          evidence: null,
          automaticRecoveryAuthorized: false,
          retryAuthorized: false,
          deletionAuthorized: false,
          routingChangeAuthorized: false,
          recordsModified: false
        });
      }

      let inspection;

      try {
        inspection =
          this.storageInspector.inspectMigration({
            sourceShardId: history.sourceShardId,
            destinationShardId:
              history.destinationShardId,
            userId: identity.userId,
            projectId
          });
      } catch (error) {
        this.recordEvent(
          identity,
          projectId,
          "MANUAL_INTERVENTION_REQUIRED",
          {
            reason: "INSPECTION_FAILED",
            errorCode:
              error?.code || "SHARD_INSPECTION_FAILED",
            assessmentOnly: true
          }
        );

        return Object.freeze({
          planId: identity.planId,
          projectId,
          outcome: "UNKNOWN",
          reason:
            "Shard inspection failed. Manual investigation is required.",
          assessmentOnly: true,
          inspection: null,
          evidence: null,
          automaticRecoveryAuthorized: false,
          retryAuthorized: false,
          deletionAuthorized: false,
          routingChangeAuthorized: false,
          recordsModified: false
        });
      }

      this.recordEvent(
        identity,
        projectId,
        "SOURCE_CHECKED",
        {
          snapshot: safeSnapshot(inspection.source)
        }
      );

      this.recordEvent(
        identity,
        projectId,
        "DESTINATION_CHECKED",
        {
          snapshot: safeSnapshot(inspection.destination)
        }
      );

      const executionAfter =
        this.getExecutionEvidence(
          identity.planId,
          history
        );

      if (executionAfter.activeClaim) {
        this.recordEvent(
          identity,
          projectId,
          "MANUAL_INTERVENTION_REQUIRED",
          {
            reason: "EXECUTION_CLAIM_PRESENT_AFTER_INSPECTION",
            assessmentOnly: true
          }
        );

        return Object.freeze({
          planId: identity.planId,
          projectId,
          outcome: "UNKNOWN",
          reason:
            "Execution ownership changed during assessment. Evidence cannot authorize reconciliation.",
          assessmentOnly: true,
          executionClaimActive: true,
          inspection,
          evidence: null,
          automaticRecoveryAuthorized: false,
          retryAuthorized: false,
          deletionAuthorized: false,
          routingChangeAuthorized: false,
          recordsModified: false
        });
      }

      const evidence = this.classifier({
        history,
        inspection
      });

      const result = Object.freeze({
        planId: identity.planId,
        projectId,
        outcome: evidence.outcome,
        reason: evidence.reason,
        assessmentOnly: true,
        inspection,
        evidence,
        completionReceipt:
          executionAfter.completionReceipt,
        executionClaimActive: false,
        executorQuiescenceVerified: false,
        routingStateVerified: false,
        statusTransitionAllowed: false,
        automaticRecoveryAuthorized: false,
        retryAuthorized: false,
        deletionAuthorized: false,
        routingChangeAuthorized: false,
        recordsModified: false,
        routingChanged: false
      });

      this.recordEvent(
        identity,
        projectId,
        "ASSESSMENT_COMPLETED",
        {
          outcome: evidence.outcome,
          reason: evidence.reason,
          completionReceiptVerified:
            Boolean(executionAfter.completionReceipt),
          assessmentOnly: true
        }
      );

      return result;
    } finally {
      if (releaseRequired) {
        try {
          this.historyStore.releaseRecoveryAssessment(
            identity.planId,
            identity.userId,
            projectId,
            identity.actorId,
            claim.claimId
          );
          releaseRequired = false;
        } catch (releaseError) {
          throw new DatabaseShardMigrationRecoveryAssessmentError(
            `Recovery assessment claim could not be safely released: ${releaseError.message}`,
            "RECOVERY_CLAIM_RELEASE_FAILED"
          );
        }
      }
    }
  }

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
}
