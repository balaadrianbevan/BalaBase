
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY SERVICE
 * Module: Read-Only Migration Recovery Assessment
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * PURPOSE:
 * - Inspect migration history.
 * - Acquire a temporary assessment claim.
 * - Inspect source and destination shard evidence.
 * - Compare verified shard snapshots.
 * - Record recovery assessment events.
 *
 * SECURITY:
 * - Read-only shard inspection.
 * - No migration replay.
 * - No record copying or deletion.
 * - No shard routing changes.
 * - User and project scoped.
 * - Does not assume an expired lease means
 *   that a migration executor has stopped.
 *
 * ADAPTER CONTRACT:
 * sourceInspector.inspectShard(input)
 * destinationInspector.inspectShard(input)
 *
 * Each inspector returns:
 * {
 *   available: true,
 *   collectionCount: number,
 *   recordCount: number,
 *   checksum: string
 * }
 */

export class DatabaseShardMigrationRecoveryServiceError
  extends Error {
  constructor(
    message,
    code = "MIGRATION_RECOVERY_SERVICE_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationRecoveryServiceError";
    this.code = code;
  }
}

const ELIGIBLE_STATUSES = new Set([
  "RUNNING",
  "FAILED",
  "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
]);

const MAX_CHECKSUM_LENGTH = 128;

function fail(message, code = "INVALID_INPUT") {
  throw new DatabaseShardMigrationRecoveryServiceError(
    message,
    code
  );
}

function validateString(value, label, maximum = 128) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maximum
  ) {
    fail(`Invalid ${label}.`);
  }

  return value.trim();
}

function validateCount(value, label) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    fail(`Invalid ${label}.`, "INVALID_INSPECTION_RESULT");
  }

  return value;
}

function normalizeEvidence(result, side) {
  if (!result || typeof result !== "object") {
    return Object.freeze({
      side,
      available: false,
      reason: "INVALID_INSPECTION_RESULT"
    });
  }

  if (result.available !== true) {
    return Object.freeze({
      side,
      available: false,
      reason: "INSPECTION_UNAVAILABLE"
    });
  }

  const collectionCount = validateCount(
    result.collectionCount,
    `${side} collection count`
  );

  const recordCount = validateCount(
    result.recordCount,
    `${side} record count`
  );

  const checksum = validateString(
    result.checksum,
    `${side} checksum`,
    MAX_CHECKSUM_LENGTH
  );

  return Object.freeze({
    side,
    available: true,
    collectionCount,
    recordCount,
    checksum
  });
}

function safeErrorCode(error) {
  if (
    error &&
    typeof error.code === "string" &&
    /^[A-Z0-9_]{1,64}$/.test(error.code)
  ) {
    return error.code;
  }

  return "INSPECTION_FAILED";
}

async function inspectSafely(inspector, input, side) {
  try {
    const result = await inspector.inspectShard(input);

    return normalizeEvidence(result, side);
  } catch (error) {
    return Object.freeze({
      side,
      available: false,
      reason: safeErrorCode(error)
    });
  }
}

function compareEvidence(source, destination) {
  if (!source.available || !destination.available) {
    return Object.freeze({
      outcome: "INSPECTION_INCOMPLETE",
      matching: false,
      explanation:
        "One or both shard inspections were unavailable."
    });
  }

  const countsMatch =
    source.collectionCount === destination.collectionCount &&
    source.recordCount === destination.recordCount;

  const checksumsMatch =
    source.checksum === destination.checksum;

  if (countsMatch && checksumsMatch) {
    return Object.freeze({
      outcome: "MATCHED_AT_INSPECTION",
      matching: true,
      explanation:
        "Source and destination evidence matched during this assessment."
    });
  }

  return Object.freeze({
    outcome: "DIVERGENT_AT_INSPECTION",
    matching: false,
    explanation:
      "Source and destination evidence did not match."
  });
}

export class DatabaseShardMigrationRecoveryService {
  constructor(options = {}) {
    const {
      historyStore,
      sourceInspector,
      destinationInspector
    } = options;

    if (
      !historyStore ||
      typeof historyStore.getByPlanId !== "function" ||
      typeof historyStore.claimRecoveryAssessment !== "function" ||
      typeof historyStore.recordRecoveryEvent !== "function" ||
      typeof historyStore.releaseRecoveryAssessment !== "function"
    ) {
      fail(
        "A compatible migration history store is required.",
        "INVALID_HISTORY_STORE"
      );
    }

    if (
      !sourceInspector ||
      typeof sourceInspector.inspectShard !== "function"
    ) {
      fail(
        "A source shard inspector is required.",
        "INVALID_SOURCE_INSPECTOR"
      );
    }

    if (
      !destinationInspector ||
      typeof destinationInspector.inspectShard !== "function"
    ) {
      fail(
        "A destination shard inspector is required.",
        "INVALID_DESTINATION_INSPECTOR"
      );
    }

    this.historyStore = historyStore;
    this.sourceInspector = sourceInspector;
    this.destinationInspector = destinationInspector;
  }

  async assess(input = {}) {
    const planId = validateString(input.planId, "plan ID");
    const userId = validateString(input.userId, "user ID");
    const projectId = validateString(input.projectId, "project ID");
    const actorId = validateString(input.actorId, "actor ID");

    const history = this.historyStore.getByPlanId(
      planId,
      userId
    );

    if (!history || history.projectId !== projectId) {
      fail(
        "Migration history record not found.",
        "HISTORY_NOT_FOUND"
      );
    }

    if (!ELIGIBLE_STATUSES.has(history.status)) {
      fail(
        "Migration is not eligible for recovery assessment.",
        "RECOVERY_NOT_ELIGIBLE"
      );
    }

    const claimResult =
      this.historyStore.claimRecoveryAssessment(
        planId,
        userId,
        projectId,
        actorId,
        input.leaseOptions || {}
      );

    const claimId = claimResult.claim.claimId;

    const inspectionInput = Object.freeze({
      planId,
      userId,
      projectId
    });

    let assessmentResult;
    let assessmentError;

    try {
      const source = await inspectSafely(
        this.sourceInspector,
        Object.freeze({
          ...inspectionInput,
          shardId: history.sourceShardId
        }),
        "SOURCE"
      );

      this.historyStore.recordRecoveryEvent(
        planId,
        userId,
        projectId,
        actorId,
        "SOURCE_CHECKED",
        {
          available: source.available,
          reason: source.reason || null,
          collectionCount: source.collectionCount ?? null,
          recordCount: source.recordCount ?? null,
          checksum: source.checksum ?? null
        }
      );

      const destination = await inspectSafely(
        this.destinationInspector,
        Object.freeze({
          ...inspectionInput,
          shardId: history.destinationShardId
        }),
        "DESTINATION"
      );

      this.historyStore.recordRecoveryEvent(
        planId,
        userId,
        projectId,
        actorId,
        "DESTINATION_CHECKED",
        {
          available: destination.available,
          reason: destination.reason || null,
          collectionCount: destination.collectionCount ?? null,
          recordCount: destination.recordCount ?? null,
          checksum: destination.checksum ?? null
        }
      );

      const comparison = compareEvidence(
        source,
        destination
      );

      const assessment = Object.freeze({
        planId,
        userId,
        projectId,
        originalStatus: history.status,
        outcome: comparison.outcome,
        source,
        destination,
        comparison,
        assessmentOnly: true,
        executorQuiescenceVerified: false,
        automaticRecoveryAuthorized: false,
        recordsModified: false,
        routingChanged: false,
        assessedAt: new Date().toISOString()
      });

      this.historyStore.recordRecoveryEvent(
        planId,
        userId,
        projectId,
        actorId,
        "ASSESSMENT_COMPLETED",
        {
          outcome: comparison.outcome,
          assessmentOnly: true,
          executorQuiescenceVerified: false,
          automaticRecoveryAuthorized: false
        }
      );

      assessmentResult = assessment;
    } catch (error) {
      assessmentError = error;

      try {
        this.historyStore.recordRecoveryEvent(
          planId,
          userId,
          projectId,
          actorId,
          "MANUAL_INTERVENTION_REQUIRED",
          {
            reason: safeErrorCode(error),
            assessmentOnly: true
          }
        );
      } catch {
        // Preserve the original assessment error.
      }
    } finally {
      try {
        this.historyStore.releaseRecoveryAssessment(
          planId,
          userId,
          projectId,
          actorId,
          claimId
        );
      } catch (releaseError) {
        if (!assessmentError) {
          assessmentError = new DatabaseShardMigrationRecoveryServiceError(
            "Assessment finished, but its claim could not be released. The lease must expire or be reconciled.",
            "RECOVERY_CLAIM_RELEASE_FAILED"
          );

          assessmentError.cause = releaseError;
        }
      }
    }

    if (assessmentError) {
      throw assessmentError;
    }

    return assessmentResult;
  }
}
