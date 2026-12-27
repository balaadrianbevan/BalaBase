
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY MANAGER
 * Module: Persistent Migration Recovery
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Detects interrupted migrations and reconciles
 * persistent history against actual storage evidence.
 *
 * SAFETY:
 * - Never automatically repeats a migration.
 * - Never deletes source or destination records.
 * - Never changes shard routing.
 * - Requires explicit recovery authorization.
 * - Does not assume that a failed operation rolled back.
 */

export class DatabaseShardMigrationRecoveryError
  extends Error {
  constructor(
    message,
    code = "MIGRATION_RECOVERY_ERROR"
  ) {
    super(message);
    this.name = "DatabaseShardMigrationRecoveryError";
    this.code = code;
  }
}

const RECOVERABLE_STATUSES = new Set([
  "RUNNING",
  "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
]);

const VALID_OUTCOMES = new Set([
  "SOURCE_ONLY",
  "VERIFIED_COPY",
  "INCONSISTENT",
  "UNKNOWN"
]);

function validateString(value, label, maximum = 128) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maximum
  ) {
    throw new DatabaseShardMigrationRecoveryError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value.trim();
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

export class DatabaseShardMigrationRecoveryManager {
  constructor(options = {}) {
    const {
      historyStore,
      inspectStorage,
      authorizeRecovery
    } = options;

    if (!historyStore) {
      throw new DatabaseShardMigrationRecoveryError(
        "A persistent migration history store is required.",
        "HISTORY_STORE_REQUIRED"
      );
    }

    if (
      typeof historyStore.getByPlanId !== "function" ||
      typeof historyStore.listByProject !== "function" ||
      typeof historyStore.update !== "function"
    ) {
      throw new DatabaseShardMigrationRecoveryError(
        "Invalid migration history store.",
        "INVALID_HISTORY_STORE"
      );
    }

    if (typeof inspectStorage !== "function") {
      throw new DatabaseShardMigrationRecoveryError(
        "A storage inspection function is required.",
        "STORAGE_INSPECTOR_REQUIRED"
      );
    }

    if (typeof authorizeRecovery !== "function") {
      throw new DatabaseShardMigrationRecoveryError(
        "An explicit recovery authorization function is required.",
        "AUTHORIZER_REQUIRED"
      );
    }

    this.historyStore = historyStore;
    this.inspectStorage = inspectStorage;
    this.authorizeRecovery = authorizeRecovery;

    this.closed = false;
    this.activeRecoveries = new Set();
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationRecoveryError(
        "Migration recovery manager is closed.",
        "MANAGER_CLOSED"
      );
    }

    if (this.historyStore.closed === true) {
      throw new DatabaseShardMigrationRecoveryError(
        "Migration history store is closed.",
        "DEPENDENCY_CLOSED"
      );
    }
  }

  validateOwner(userId) {
    return validateString(userId, "user ID");
  }

  getOwnedHistory(planId, userId) {
    const history = this.historyStore.getByPlanId(
      planId,
      userId
    );

    if (!history) {
      throw new DatabaseShardMigrationRecoveryError(
        "Migration history not found.",
        "HISTORY_NOT_FOUND"
      );
    }

    return history;
  }

  /*
   * Recovery authorization is delegated to the application's
   * trusted security layer.
   *
   * The caller must supply userId from a trusted authenticated
   * context, never directly from an untrusted request body.
   */

  async requireAuthorization(input) {
    let authorized;

    try {
      authorized = await this.authorizeRecovery(
        Object.freeze({
          userId: input.userId,
          projectId: input.projectId,
          planId: input.planId,
          action: "RECONCILE_MIGRATION"
        })
      );
    } catch {
      throw new DatabaseShardMigrationRecoveryError(
        "Recovery authorization could not be verified.",
        "AUTHORIZATION_FAILED"
      );
    }

    if (authorized !== true) {
      throw new DatabaseShardMigrationRecoveryError(
        "Explicit recovery authorization is required.",
        "RECOVERY_NOT_AUTHORIZED"
      );
    }
  }

  /*
   * Validates the evidence returned by the storage inspector.
   *
   * Required fields:
   * sourceExists: boolean
   * destinationExists: boolean
   * sourceChecksum: string|null
   * destinationChecksum: string|null
   * sourcePreserved: boolean
   * routingChanged: boolean
   *
   * The inspector must perform real storage checks.
   * This manager does not infer storage state from history alone.
   */

  validateEvidence(evidence) {
    if (!isPlainObject(evidence)) {
      throw new DatabaseShardMigrationRecoveryError(
        "Storage inspection returned invalid evidence.",
        "INVALID_STORAGE_EVIDENCE"
      );
    }

    const booleanFields = [
      "sourceExists",
      "destinationExists",
      "sourcePreserved",
      "routingChanged"
    ];

    for (const field of booleanFields) {
      if (typeof evidence[field] !== "boolean") {
        throw new DatabaseShardMigrationRecoveryError(
          `Invalid storage evidence field: ${field}.`,
          "INVALID_STORAGE_EVIDENCE"
        );
      }
    }

    for (const field of [
      "sourceChecksum",
      "destinationChecksum"
    ]) {
      const value = evidence[field];

      if (
        value !== null &&
        value !== undefined &&
        (
          typeof value !== "string" ||
          value.length > 128
        )
      ) {
        throw new DatabaseShardMigrationRecoveryError(
          `Invalid storage evidence field: ${field}.`,
          "INVALID_STORAGE_EVIDENCE"
        );
      }
    }

    return Object.freeze({
      sourceExists: evidence.sourceExists,
      destinationExists: evidence.destinationExists,
      sourceChecksum: evidence.sourceChecksum ?? null,
      destinationChecksum: evidence.destinationChecksum ?? null,
      sourcePreserved: evidence.sourcePreserved,
      routingChanged: evidence.routingChanged
    });
  }

  /*
   * Classifies observed storage state.
   *
   * VERIFIED_COPY:
   * Destination checksum matches expected checksum,
   * source remains present and preserved,
   * and routing has not changed.
   *
   * SOURCE_ONLY:
   * Source remains present and destination is absent.
   *
   * INCONSISTENT:
   * Evidence contradicts the expected safe state.
   *
   * UNKNOWN:
   * Evidence is incomplete or cannot establish a safe outcome.
   */

  classifyEvidence(history, evidence) {
    const expectedChecksum = history.checksum;
    const hasExpectedChecksum =
      typeof expectedChecksum === "string" &&
      expectedChecksum.length > 0;

    // Definitive safety contradictions take precedence over missing
    // checksum data: lost source, changed routing, or unpreserved
    // source can never be classified as merely unknown.
    if (
      evidence.routingChanged ||
      !evidence.sourceExists ||
      !evidence.sourcePreserved
    ) {
      return "INCONSISTENT";
    }

    if (
      evidence.sourceExists &&
      evidence.destinationExists &&
      evidence.sourcePreserved === true &&
      evidence.routingChanged === false &&
      hasExpectedChecksum &&
      evidence.destinationChecksum === expectedChecksum &&
      evidence.sourceChecksum === expectedChecksum
    ) {
      return "VERIFIED_COPY";
    }

    if (
      evidence.sourceExists &&
      !evidence.destinationExists &&
      evidence.sourcePreserved === true &&
      evidence.routingChanged === false &&
      (
        expectedChecksum === null ||
        expectedChecksum === undefined ||
        (
          typeof evidence.sourceChecksum === "string" &&
          evidence.sourceChecksum === expectedChecksum
        )
      )
    ) {
      return "SOURCE_ONLY";
    }

    // A checksum mismatch is inconsistent only when both sides of
    // the comparison are actually known. Missing checksums are
    // incomplete evidence and must remain UNKNOWN.
    if (
      hasExpectedChecksum &&
      (
        (
          evidence.destinationExists &&
          typeof evidence.destinationChecksum === "string" &&
          evidence.destinationChecksum !== expectedChecksum
        ) ||
        (
          evidence.sourceExists &&
          typeof evidence.sourceChecksum === "string" &&
          evidence.sourceChecksum !== expectedChecksum
        )
      )
    ) {
      return "INCONSISTENT";
    }

    return "UNKNOWN";
  }

  /*
   * Read-only inspection.
   *
   * Does not update history or perform recovery actions.
   */

  async inspectMigration(planId, userId) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = this.validateOwner(userId);

    const history = this.getOwnedHistory(
      id,
      ownerId
    );

    if (!RECOVERABLE_STATUSES.has(history.status)) {
      throw new DatabaseShardMigrationRecoveryError(
        `Migration status ${history.status} does not require recovery inspection.`,
        "NOT_RECOVERABLE"
      );
    }

    let rawEvidence;

    try {
      rawEvidence = await this.inspectStorage(
        Object.freeze({
          planId: history.planId,
          userId: history.userId,
          projectId: history.projectId,
          sourceShardId: history.sourceShardId,
          destinationShardId: history.destinationShardId,
          expectedChecksum: history.checksum
        })
      );
    } catch {
      throw new DatabaseShardMigrationRecoveryError(
        "Actual storage state could not be inspected.",
        "STORAGE_INSPECTION_FAILED"
      );
    }

    const evidence = this.validateEvidence(rawEvidence);

    const outcome = this.classifyEvidence(
      history,
      evidence
    );

    return Object.freeze({
      planId: id,
      userId: ownerId,
      projectId: history.projectId,
      previousStatus: history.status,
      outcome,
      evidence,
      safeToDeclareVerified: outcome === "VERIFIED_COPY",
      safeToDeclareNotCopied: outcome === "SOURCE_ONLY",
      automaticRetryAllowed: false,
      automaticDeletionAllowed: false,
      automaticRoutingChangeAllowed: false
    });
  }

  /*
   * Reconciles history only after explicit authorization.
   *
   * This operation does not copy, delete, retry or reroute data.
   * It updates persistent history based on verified evidence.
   */

  async reconcileMigration(planId, userId) {
    this.ensureOpen();

    const id = validateString(planId, "plan ID");
    const ownerId = this.validateOwner(userId);

    const initialHistory = this.getOwnedHistory(
      id,
      ownerId
    );

    await this.requireAuthorization({
      planId: id,
      userId: ownerId,
      projectId: initialHistory.projectId
    });

    const recoveryKey = `${ownerId}:${id}`;

    if (this.activeRecoveries.has(recoveryKey)) {
      throw new DatabaseShardMigrationRecoveryError(
        "Recovery inspection is already running.",
        "RECOVERY_ALREADY_RUNNING"
      );
    }

    this.activeRecoveries.add(recoveryKey);

    try {
      const inspection = await this.inspectMigration(
        id,
        ownerId
      );

      /*
       * Re-read before writing to avoid acting on a stale
       * status if another process changed the history.
       */

      const latestHistory = this.getOwnedHistory(
        id,
        ownerId
      );

      if (
        latestHistory.status !== initialHistory.status ||
        !RECOVERABLE_STATUSES.has(latestHistory.status)
      ) {
        throw new DatabaseShardMigrationRecoveryError(
          "Migration history changed during recovery inspection.",
          "HISTORY_CHANGED"
        );
      }

      const recoveryMetadata = {
        ...(isPlainObject(latestHistory.metadata)
          ? latestHistory.metadata
          : {}),
        recovery: {
          inspectedAt: new Date().toISOString(),
          outcome: inspection.outcome,
          evidence: inspection.evidence,
          automaticRetryAllowed: false,
          automaticDeletionAllowed: false,
          automaticRoutingChangeAllowed: false
        }
      };

      let updatedHistory;

      if (inspection.outcome === "VERIFIED_COPY") {
        updatedHistory = this.historyStore.update(
          id,
          ownerId,
          {
            status: "COPIED_AND_VERIFIED",
            checksum: inspection.evidence.destinationChecksum,
            metadata: recoveryMetadata,
            completedAt: new Date().toISOString(),
            errorCode: null,
            errorMessage: null
          }
        );
      } else if (inspection.outcome === "SOURCE_ONLY") {
        updatedHistory = this.historyStore.update(
          id,
          ownerId,
          {
            status: "FAILED",
            metadata: recoveryMetadata,
            errorCode: "RECOVERY_SOURCE_ONLY",
            errorMessage:
              "Recovery confirmed that the source remains intact and no destination copy exists. No automatic retry was performed.",
            completedAt: new Date().toISOString()
          }
        );
      } else {
        /*
         * Keep the uncertain status. Never convert ambiguous
         * evidence into success or a safely retryable failure.
         */

        updatedHistory = this.historyStore.update(
          id,
          ownerId,
          {
            status:
              "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN",
            metadata: recoveryMetadata,
            errorCode: "RECOVERY_OUTCOME_UNCERTAIN",
            errorMessage:
              "Storage evidence was inconsistent or insufficient. Manual investigation is required."
          }
        );
      }

      return Object.freeze({
        success: true,
        planId: id,
        outcome: inspection.outcome,
        history: updatedHistory,
        automaticRetryPerformed: false,
        sourceDeletionPerformed: false,
        routingChanged: false
      });
    } finally {
      this.activeRecoveries.delete(recoveryKey);
    }
  }

  /*
   * Lists migrations for one user and project.
   * Does not automatically inspect or modify them.
   */

  listRecoverableMigrations(userId, projectId, options = {}) {
    this.ensureOpen();

    const ownerId = this.validateOwner(userId);
    const project = validateString(
      projectId,
      "project ID"
    );

    const records = this.historyStore.listByProject(
      ownerId,
      project,
      options
    );

    return records.filter(record =>
      RECOVERABLE_STATUSES.has(record.status)
    );
  }

  /*
   * Returns recovery manager health information.
   */

  getStatus() {
    this.ensureOpen();

    return Object.freeze({
      mode: "PERSISTENT_MIGRATION_RECOVERY",
      recoveryEnabled: true,
      storageInspectionRequired: true,
      explicitAuthorizationRequired: true,
      automaticRetryEnabled: false,
      automaticDeletionEnabled: false,
      automaticRoutingChangeEnabled: false,
      activeRecoveryCount: this.activeRecoveries.size
    });
  }

  /*
   * Closes the manager wrapper only.
   * Does not close the shared history store.
   */

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    if (this.activeRecoveries.size > 0) {
      throw new DatabaseShardMigrationRecoveryError(
        "Cannot close while recovery inspections are active.",
        "ACTIVE_RECOVERIES"
      );
    }

    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
}
