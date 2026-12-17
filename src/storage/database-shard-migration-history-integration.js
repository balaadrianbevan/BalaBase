
/*
 * BALABASE DATABASE SHARD MIGRATION HISTORY INTEGRATION
 * Module: Fenced Execution and Durable Migration History
 * Version: 1.1.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Integrates:
 * - DatabaseShardMigrationManager
 * - DatabaseShardMigrationExecutor
 * - DatabaseShardMigrationHistory
 * - DatabaseShardMigrationExecutionCoordinator
 * - DatabaseShardMigrationExecutionIntegration
 *
 * SECURITY:
 * - Persistent execution ownership is required.
 * - Executor operations receive a fencing assertion.
 * - Execution outcomes are persisted before claim release.
 * - Durable completion receipts are verified.
 * - Failed persistence does not release the claim.
 * - Successful history is recorded only after receipt verification.
 * - Source records are preserved.
 * - Automatic routing changes are disabled.
 * - No automatic migration replay or claim takeover.
 */

import {
  DatabaseShardMigrationExecutionIntegration
} from "./database-shard-migration-execution-integration.js";

export class DatabaseShardMigrationHistoryIntegrationError
  extends Error {
  constructor(
    message,
    code = "MIGRATION_HISTORY_INTEGRATION_ERROR",
    cause
  ) {
    super(message, cause ? { cause } : undefined);
    this.name =
      "DatabaseShardMigrationHistoryIntegrationError";
    this.code = code;
  }
}

function validMethod(value) {
  return typeof value === "function";
}

function safeMessage(error, fallback = "Migration execution failed.") {
  return typeof error?.message === "string"
    ? error.message.slice(0, 2000)
    : fallback;
}

function safeErrorCode(error, fallback = "MIGRATION_EXECUTION_FAILED") {
  return typeof error?.code === "string" &&
    error.code.trim().length > 0
    ? error.code.slice(0, 128)
    : fallback;
}

export class DatabaseShardMigrationHistoryIntegration {
  constructor(options = {}) {
    const {
      migrationManager,
      migrationExecutor,
      historyStore,
      coordinator
    } = options;

    if (!migrationManager) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A migration manager is required.",
        "MIGRATION_MANAGER_REQUIRED"
      );
    }

    if (
      !validMethod(migrationManager.planMigration) ||
      !validMethod(migrationManager.getPlan) ||
      !validMethod(migrationManager.cancelPlan)
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Invalid migration manager.",
        "INVALID_MIGRATION_MANAGER"
      );
    }

    if (!migrationExecutor) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A migration executor is required.",
        "MIGRATION_EXECUTOR_REQUIRED"
      );
    }

    if (
      !validMethod(migrationExecutor.executeMigration) ||
      !validMethod(migrationExecutor.getExecutionStatus)
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Invalid migration executor.",
        "INVALID_MIGRATION_EXECUTOR"
      );
    }

    if (migrationExecutor.manager !== migrationManager) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "The executor must use the supplied migration manager.",
        "MIGRATION_MANAGER_MISMATCH"
      );
    }

    if (!historyStore) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A persistent migration history store is required.",
        "HISTORY_STORE_REQUIRED"
      );
    }

    if (
      !validMethod(historyStore.create) ||
      !validMethod(historyStore.getByPlanId) ||
      !validMethod(historyStore.update) ||
      !validMethod(historyStore.listByProject) ||
      !validMethod(historyStore.countByProject)
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Invalid migration history store.",
        "INVALID_HISTORY_STORE"
      );
    }

    if (!coordinator) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A persistent execution coordinator is required.",
        "EXECUTION_COORDINATOR_REQUIRED"
      );
    }

    if (
      !validMethod(coordinator.acquire) ||
      !validMethod(coordinator.assertOwnership) ||
      !validMethod(coordinator.release) ||
      !validMethod(coordinator.getCompletion)
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Invalid persistent execution coordinator.",
        "INVALID_EXECUTION_COORDINATOR"
      );
    }

    this.migrationManager = migrationManager;
    this.migrationExecutor = migrationExecutor;
    this.historyStore = historyStore;
    this.coordinator = coordinator;

    this.activeExecutions = new Set();
    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Migration history integration is closed.",
        "INTEGRATION_CLOSED"
      );
    }

    if (
      this.historyStore.closed === true ||
      this.migrationExecutor.closed === true ||
      this.coordinator.closed === true
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A required migration component is closed.",
        "DEPENDENCY_CLOSED"
      );
    }

    this.migrationManager.ensureOpen?.();
    this.migrationExecutor.ensureOpen?.();
  }

  validateOwnerId(userId) {
    if (
      typeof userId !== "string" ||
      !userId.trim() ||
      userId.trim().length > 128
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A valid trusted user ID is required.",
        "INVALID_USER_ID"
      );
    }

    return userId.trim();
  }

  getOwnedHistory(planId, userId) {
    const ownerId = this.validateOwnerId(userId);

    const history = this.historyStore.getByPlanId(
      planId,
      ownerId
    );

    if (!history) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Migration history was not found for this user.",
        "HISTORY_NOT_FOUND"
      );
    }

    return history;
  }

  /*
   * Creates a migration plan and immediately persists
   * its initial history record.
   *
   * userId must come from a trusted authenticated
   * security context, not an untrusted request body.
   */

  async planMigration(input = {}) {
    this.ensureOpen();

    if (!input || typeof input !== "object") {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Migration planning input is required.",
        "INVALID_INPUT"
      );
    }

    const userId = this.validateOwnerId(input.userId);

    const plan = await this.migrationManager.planMigration({
      ...input,
      userId
    });

    try {
      const history = this.historyStore.create({
        planId: plan.planId,
        userId: plan.userId,
        projectId: plan.projectId,
        sourceShardId: plan.sourceShardId,
        destinationShardId: plan.destinationShardId,
        status: "PLANNED",
        metadata: {
          mode: plan.mode,
          createdAt: plan.createdAt,
          expiresAt: plan.expiresAt,
          sourceChecksum: plan.sourceChecksum,
          destinationConflictCount:
            plan.destinationConflictCount,
          readyForCopy: plan.readyForCopy
        }
      });

      return Object.freeze({
        plan,
        history
      });
    } catch (error) {
      /*
       * Do not leave an untracked in-memory plan
       * if persistent history creation fails.
       */

      try {
        this.migrationManager.cancelPlan(plan.planId);
      } catch {
        // Preserve the original history creation error.
      }

      throw new DatabaseShardMigrationHistoryIntegrationError(
        `Could not persist migration planning history: ${safeMessage(error)}`,
        "HISTORY_CREATE_FAILED",
        error
      );
    }
  }

  /*
   * Validates that executor output matches the
   * migration plan and safety requirements.
   */

  validateExecutionResult(result, planId, history) {
    if (
      !result ||
      result.status !== "COPIED_AND_VERIFIED"
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Executor returned an unexpected migration status.",
        "UNEXPECTED_EXECUTION_STATUS"
      );
    }

    if (
      result.planId !== planId ||
      result.sourceShardId !== history.sourceShardId ||
      result.destinationShardId !== history.destinationShardId
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Executor result does not match the migration history.",
        "EXECUTION_RESULT_MISMATCH"
      );
    }

    if (
      result.sourcePreserved !== true ||
      result.routingChanged !== false
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Executor reported an unsafe migration outcome.",
        "UNSAFE_EXECUTION_RESULT"
      );
    }

    return result;
  }

  /*
   * Persists the executor outcome while the
   * persistent coordinator claim is still active.
   *
   * A successful executor return is initially stored
   * as RUNNING. It is not marked verified until the
   * coordinator's durable receipt is confirmed.
   */

  persistExecutionOutcome(
    planId,
    ownerId,
    outcome,
    startedAt
  ) {
    const current = this.getOwnedHistory(
      planId,
      ownerId
    );

    const metadata = {
      ...(current.metadata || {}),
      executionOutcome: outcome,
      executionFencingToken: outcome.fencingToken,
      executionOutcomeRecordedAt: outcome.recordedAt
    };

    if (outcome.status === "EXECUTION_RETURNED") {
      this.historyStore.update(
        planId,
        ownerId,
        {
          status: "RUNNING",
          metadata
        }
      );

      return;
    }

    if (outcome.status !== "FAILED_OR_UNCERTAIN") {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "The execution outcome has an unsupported status.",
        "INVALID_EXECUTION_OUTCOME"
      );
    }

    /*
     * Inspect the executor's own recorded state.
     * A failed call does not prove that the destination
     * transaction was rolled back.
     */

    const executionStatus =
      this.migrationExecutor.getExecutionStatus();

    const uncertain =
      executionStatus?.status ===
      "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN";

    const failureStatus = uncertain
      ? "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
      : "FAILED";

    const errorCode =
      executionStatus?.errorCode ||
      outcome.error?.code ||
      "MIGRATION_EXECUTION_FAILED";

    const errorMessage = safeMessage(
      outcome.error,
      "Migration execution failed."
    );

    this.historyStore.update(
      planId,
      ownerId,
      {
        status: failureStatus,
        errorCode,
        errorMessage,
        startedAt,
        completedAt: outcome.recordedAt,
        metadata
      }
    );
  }

  /*
   * Executes a previously planned migration.
   *
   * userId must be obtained from trusted authentication
   * context by the calling API.
   *
   * Persistent execution ownership is acquired before
   * the executor is allowed to perform migration work.
   */

  async executeMigration(planId, userId) {
    this.ensureOpen();

    const ownerId = this.validateOwnerId(userId);

    if (
      typeof planId !== "string" ||
      !planId.trim()
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A valid migration plan ID is required.",
        "INVALID_PLAN_ID"
      );
    }

    const id = planId.trim();

    const history = this.getOwnedHistory(
      id,
      ownerId
    );

    if (history.status !== "PLANNED") {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        `Migration cannot execute from status ${history.status}.`,
        "INVALID_MIGRATION_STATE"
      );
    }

    if (this.activeExecutions.has(id)) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "This migration is already executing.",
        "MIGRATION_ALREADY_RUNNING"
      );
    }

    const plan = this.migrationManager.getPlan(id);

    if (!plan) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "The migration plan is no longer available.",
        "PLAN_NOT_FOUND"
      );
    }

    if (plan.userId !== ownerId) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Migration ownership verification failed.",
        "OWNERSHIP_MISMATCH"
      );
    }

    if (plan.projectId !== history.projectId) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Migration project does not match persistent history.",
        "PROJECT_MISMATCH"
      );
    }

    if (
      plan.sourceShardId !== history.sourceShardId ||
      plan.destinationShardId !== history.destinationShardId
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Migration shard assignments do not match history.",
        "SHARD_ASSIGNMENT_MISMATCH"
      );
    }

    const startedAt = new Date().toISOString();

    /*
     * Persist RUNNING before acquiring execution work.
     * If this update fails, the executor is never invoked.
     */

    this.historyStore.update(
      id,
      ownerId,
      {
        status: "RUNNING",
        collectionCount: plan.collectionCount,
        recordCount: plan.recordCount,
        checksum: plan.sourceChecksum,
        startedAt
      }
    );

    this.activeExecutions.add(id);

    try {
      const executionIntegration =
        new DatabaseShardMigrationExecutionIntegration({
          coordinator: this.coordinator,

          /*
           * The fencing assertion is passed directly
           * into the executor. The executor must check
           * it throughout its migration operations.
           */

          execute: async ({
            assertOwnership,
            fencingToken
          }) => {
            assertOwnership();

            const result =
              await this.migrationExecutor.executeMigration(
                id,
                {
                  assertOwnership
                }
              );

            assertOwnership();

            return this.validateExecutionResult(
              result,
              id,
              history
            );
          },

          /*
           * Persist the outcome before the coordinator
           * writes its completion receipt and releases
           * the persistent claim.
           */

          persistOutcome: async outcome => {
            this.persistExecutionOutcome(
              id,
              ownerId,
              outcome,
              startedAt
            );
          }
        });

      const coordinated =
        await executionIntegration.execute({
          planId: id,
          ownerId,
          context: {
            projectId: plan.projectId,
            sourceShardId: plan.sourceShardId,
            destinationShardId: plan.destinationShardId
          }
        });

      /*
       * The execution integration returns only after
       * the durable completion receipt has been checked.
       */

      if (
        coordinated.completionReceiptVerified !== true ||
        coordinated.claimReleased !== true ||
        coordinated.outcomePersisted !== true
      ) {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          "Migration completion could not be confirmed.",
          "COMPLETION_RECEIPT_VERIFICATION_FAILED"
        );
      }

      const result = coordinated.result;

      /*
       * Only now may history become COPIED_AND_VERIFIED.
       * If this final update fails, the persistent outcome
       * and completion receipt remain available for recovery.
       */

      let updatedHistory;

      try {
        const current = this.getOwnedHistory(
          id,
          ownerId
        );

        const metadata = {
          ...(current.metadata || {}),
          completionReceiptVerified: true,
          executionFencingToken: coordinated.fencingToken,
          completedAt: result.completedAt
        };

        updatedHistory = this.historyStore.update(
          id,
          ownerId,
          {
            status: "COPIED_AND_VERIFIED",
            collectionCount: result.collectionCount,
            recordCount: result.recordCount,
            checksum: result.checksum,
            startedAt: result.startedAt || startedAt,
            completedAt: result.completedAt ||
              new Date().toISOString(),
            errorCode: null,
            errorMessage: null,
            metadata
          }
        );
      } catch (error) {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          "The durable execution receipt is verified, but final success history could not be persisted. Manual reconciliation is required.",
          "FINAL_HISTORY_UPDATE_FAILED",
          error
        );
      }

      return Object.freeze({
        success: true,
        result,
        history: updatedHistory,
        fencingToken: coordinated.fencingToken,
        completionReceiptVerified: true
      });
    } catch (error) {
      /*
       * A coordinator conflict means another execution
       * already owns this migration. Do not overwrite
       * the other execution's persistent claim.
       */

      if (error?.code === "EXECUTION_ALREADY_CLAIMED") {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          "This migration already has a persistent execution claim.",
          "MIGRATION_ALREADY_RUNNING",
          error
        );
      }

      /*
       * These errors indicate that the coordinated
       * outcome/receipt protocol did not complete.
       *
       * Do not overwrite history or release the claim.
       */

      const coordinationErrors = new Set([
        "OUTCOME_PERSISTENCE_FAILED",
        "CLAIM_RELEASE_FAILED",
        "COMPLETION_RECEIPT_VERIFICATION_FAILED",
        "CLAIM_ACQUISITION_FAILED",
        "EXECUTION_OWNERSHIP_LOST",
        "COORDINATOR_CLOSED",
        "INVALID_COORDINATOR"
      ]);

      if (coordinationErrors.has(error?.code)) {
        throw error;
      }

      /*
       * An executor failure is rethrown by the execution
       * integration only after its outcome was persisted
       * and its completion receipt was verified.
       *
       * Read the persisted history instead of writing a
       * second failure update.
       */

      const persistedHistory = this.getOwnedHistory(
        id,
        ownerId
      );

      if (
        persistedHistory.status ===
        "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
      ) {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          safeMessage(error),
          "DESTINATION_COMMIT_UNCERTAIN",
          error
        );
      }

      if (persistedHistory.status === "FAILED") {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          safeMessage(error),
          "MIGRATION_EXECUTION_FAILED",
          error
        );
      }

      /*
       * Preserve errors from final history persistence
       * and unexpected result validation.
       */

      if (
        error instanceof
        DatabaseShardMigrationHistoryIntegrationError
      ) {
        throw error;
      }

      throw new DatabaseShardMigrationHistoryIntegrationError(
        safeMessage(error),
        safeErrorCode(error),
        error
      );
    } finally {
      /*
       * This is only an in-process marker.
       * It does not release or modify a persistent claim.
       */

      this.activeExecutions.delete(id);
    }
  }

  /*
   * Cancels a migration that has not started.
   * Does not delete source or destination records.
   */

  cancelMigration(planId, userId) {
    this.ensureOpen();

    const ownerId = this.validateOwnerId(userId);

    if (
      typeof planId !== "string" ||
      !planId.trim()
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A valid migration plan ID is required.",
        "INVALID_PLAN_ID"
      );
    }

    const id = planId.trim();

    const history = this.getOwnedHistory(
      id,
      ownerId
    );

    if (history.status !== "PLANNED") {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Only planned migrations can be cancelled.",
        "INVALID_MIGRATION_STATE"
      );
    }

    if (this.activeExecutions.has(id)) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "An active migration cannot be cancelled through this operation.",
        "MIGRATION_ALREADY_RUNNING"
      );
    }

    /*
     * A persistent claim also prevents cancellation,
     * including when another process owns execution.
     */

    const claim = this.coordinator.getClaim?.(id);

    if (claim) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "A migration with a persistent execution claim cannot be cancelled.",
        "MIGRATION_ALREADY_RUNNING"
      );
    }

    const cancellation =
      this.migrationManager.cancelPlan(id);

    if (!cancellation.success) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "The migration plan could not be cancelled.",
        "PLAN_CANCELLATION_FAILED"
      );
    }

    const updatedHistory = this.historyStore.update(
      id,
      ownerId,
      {
        status: "CANCELLED",
        completedAt: new Date().toISOString()
      }
    );

    return Object.freeze({
      success: true,
      planId: id,
      history: updatedHistory
    });
  }

  /*
   * Retrieves persistent history using user ownership.
   */

  getMigrationHistory(planId, userId) {
    this.ensureOpen();

    return this.getOwnedHistory(
      planId,
      userId
    );
  }

  /*
   * Lists history for one authenticated user's project.
   */

  listProjectHistory(userId, projectId, options = {}) {
    this.ensureOpen();

    const ownerId = this.validateOwnerId(userId);

    return this.historyStore.listByProject(
      ownerId,
      projectId,
      options
    );
  }

  /*
   * Counts persistent migration history for a project.
   */

  countProjectHistory(userId, projectId) {
    this.ensureOpen();

    const ownerId = this.validateOwnerId(userId);

    return this.historyStore.countByProject(
      ownerId,
      projectId
    );
  }

  /*
   * Returns integration health information.
   */

  getStatus() {
    this.ensureOpen();

    return Object.freeze({
      mode: "PERSISTENT_FENCED_MIGRATION_HISTORY",
      historyEnabled: true,
      executionEnabled: true,
      persistentExecutionCoordinationEnabled: true,
      fencingEnabled: true,
      durableCompletionReceiptsEnabled: true,
      automaticRoutingEnabled: false,
      sourceDeletionEnabled: false,
      automaticClaimTakeoverEnabled: false,
      activeExecutionCount: this.activeExecutions.size
    });
  }

  /*
   * Closes this integration wrapper only.
   * The manager, executor, history store and coordinator
   * remain owned by their original application lifecycle.
   */

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    if (this.activeExecutions.size > 0) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Cannot close integration while migrations are executing.",
        "ACTIVE_MIGRATIONS"
      );
    }

    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
}
