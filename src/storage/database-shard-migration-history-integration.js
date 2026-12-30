/*
 * BALABASE DATABASE SHARD MIGRATION HISTORY INTEGRATION
 * Module: Fenced Migration Execution and Persistent History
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
 * Completion is recorded only after a durable execution
 * receipt has been verified.
 *
 * Source records are preserved.
 * Automatic routing changes are disabled.
 */

import {
  DatabaseShardMigrationExecutionIntegration
} from "./database-shard-migration-execution-integration.js";


export class DatabaseShardMigrationHistoryIntegrationError
  extends Error {
  constructor(
    message,
    code = "MIGRATION_HISTORY_INTEGRATION_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationHistoryIntegrationError";
    this.code = code;
  }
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
      typeof migrationManager.planMigration !== "function" ||
      typeof migrationManager.getPlan !== "function" ||
      typeof migrationManager.cancelPlan !== "function"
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
      typeof migrationExecutor.executeMigration !== "function" ||
      typeof migrationExecutor.getExecutionStatus !== "function"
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
      typeof historyStore.create !== "function" ||
      typeof historyStore.getByPlanId !== "function" ||
      typeof historyStore.update !== "function"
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
      typeof coordinator.acquire !== "function" ||
      typeof coordinator.assertOwnership !== "function" ||
      typeof coordinator.release !== "function" ||
      typeof coordinator.getCompletion !== "function"
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "Invalid migration execution coordinator.",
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
      try {
        this.migrationManager.cancelPlan(plan.planId);
      } catch {
        // Preserve the original history creation error.
      }

      throw new DatabaseShardMigrationHistoryIntegrationError(
        `Could not persist migration planning history: ${error.message}`,
        "HISTORY_CREATE_FAILED"
      );
    }
  }


  validateExecutionResult(result, planId, history) {
    if (!result || result.status !== "COPIED_AND_VERIFIED") {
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
        "Executor result does not match migration history.",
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


  getFailureDetails(error, planId) {
    const executionStatus =
      this.migrationExecutor.getExecutionStatus(planId);

    const uncertain =
      executionStatus?.status ===
      "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN";

    return {
      uncertain,
      status: uncertain
        ? "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
        : "FAILED",
      errorCode:
        executionStatus?.errorCode ||
        error?.code ||
        "MIGRATION_EXECUTION_FAILED",
      errorMessage:
        typeof error?.message === "string"
          ? error.message.slice(0, 2000)
          : "Migration execution failed."
    };
  }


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

    const history = this.getOwnedHistory(id, ownerId);

    if (
      this.activeExecutions.has(id) ||
      history.status === "RUNNING"
    ) {
      throw new DatabaseShardMigrationHistoryIntegrationError(
        "This migration is already executing or has an unresolved execution claim.",
        "MIGRATION_ALREADY_RUNNING"
      );
    }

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
        "Migration plan was not found.",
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
     * Persist RUNNING before claiming execution or
     * starting any data transfer.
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
           * The executor receives the coordinator's
           * synchronous ownership assertion callback.
           */

          execute: async ({
            assertOwnership
          }) => {
            const result =
              await this.migrationExecutor.executeMigration(
                id,
                {
                  assertOwnership
                }
              );

            return this.validateExecutionResult(
              result,
              id,
              history
            );
          },


          /*
           * Persist the outcome while the persistent
           * coordinator claim is still active.
           *
           * A successful outcome remains RUNNING until
           * the durable completion receipt is verified.
           */

          persistOutcome: async outcome => {
            const metadata = {
              ...(history.metadata || {}),
              executionOutcome: outcome,
              executionFencingToken:
                outcome.fencingToken ?? null,
              executionOutcomeRecordedAt:
                new Date().toISOString()
            };

            if (outcome.status === "EXECUTION_RETURNED") {
              this.historyStore.update(
                id,
                ownerId,
                {
                  status: "RUNNING",
                  metadata
                }
              );

              return;
            }

            const failure = this.getFailureDetails(
              outcome.error || outcome,
              id
            );

            this.historyStore.update(
              id,
              ownerId,
              {
                status: failure.status,
                errorCode: failure.errorCode,
                errorMessage: failure.errorMessage,
                completedAt: new Date().toISOString(),
                metadata: {
                  ...metadata,
                  executionFailureStatus: failure.status
                }
              }
            );
          }
        });


      let execution;

      try {
        execution = await executionIntegration.execute({
          planId: id,
          ownerId,
          context: {}
        });
      } catch (error) {
        if (
          error.code === "EXECUTION_ALREADY_CLAIMED" ||
          error.code === "CLAIM_ACQUISITION_FAILED" &&
            error.cause?.code === "EXECUTION_ALREADY_CLAIMED"
        ) {
          throw new DatabaseShardMigrationHistoryIntegrationError(
            "Another execution process already owns this migration.",
            "MIGRATION_ALREADY_RUNNING"
          );
        }

        /*
         * These errors mean the durable execution state
         * could not safely be finalized. Do not overwrite
         * history or release the persistent claim here.
         */

        if (
          error.code === "OUTCOME_PERSISTENCE_FAILED" ||
          error.code === "CLAIM_RELEASE_FAILED" ||
          error.code === "COMPLETION_RECEIPT_VERIFICATION_FAILED"
        ) {
          throw error;
        }

        const currentHistory =
          this.historyStore.getByPlanId(id, ownerId);

        if (
          currentHistory?.status ===
          "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
        ) {
          throw new DatabaseShardMigrationHistoryIntegrationError(
            currentHistory.errorMessage ||
              "Destination commit outcome is uncertain.",
            "DESTINATION_COMMIT_UNCERTAIN"
          );
        }

        if (currentHistory?.status === "FAILED") {
          throw new DatabaseShardMigrationHistoryIntegrationError(
            currentHistory.errorMessage ||
              "Migration execution failed.",
            "MIGRATION_EXECUTION_FAILED"
          );
        }

        throw error;
      }


      /*
       * The execution integration returns only after
       * the durable completion receipt has been checked.
       */

      if (
        execution.completionReceiptVerified !== true ||
        execution.claimReleased !== true
      ) {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          "Migration completion receipt was not verified.",
          "COMPLETION_RECEIPT_VERIFICATION_FAILED"
        );
      }

      const result = execution.result;

      /*
       * Only now may history become COPIED_AND_VERIFIED.
       */

      let updatedHistory;

      try {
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
            metadata: {
              ...(history.metadata || {}),
              executionFencingToken:
                execution.fencingToken,
              completionReceiptVerified: true,
              completedAt:
                result.completedAt ||
                new Date().toISOString()
            }
          }
        );
      } catch (error) {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          `The durable execution receipt exists, but final verified history could not be updated: ${error.message}`,
          "FINAL_HISTORY_PERSISTENCE_FAILED"
        );
      }

      return Object.freeze({
        success: true,
        result,
        history: updatedHistory,
        fencingToken: execution.fencingToken,
        completionReceiptVerified: true
      });

    } finally {
      /*
       * This Set is only an in-process duplicate guard.
       * The persistent coordinator claim provides
       * cross-process execution ownership.
       */
      this.activeExecutions.delete(id);
    }
  }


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

    const history = this.getOwnedHistory(id, ownerId);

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


  getMigrationHistory(planId, userId) {
    this.ensureOpen();

    return this.getOwnedHistory(
      planId,
      userId
    );
  }


  listProjectHistory(userId, projectId, options = {}) {
    this.ensureOpen();

    const ownerId = this.validateOwnerId(userId);

    return this.historyStore.listByProject(
      ownerId,
      projectId,
      options
    );
  }


  countProjectHistory(userId, projectId) {
    this.ensureOpen();

    const ownerId = this.validateOwnerId(userId);

    return this.historyStore.countByProject(
      ownerId,
      projectId
    );
  }


  getStatus() {
    this.ensureOpen();

    return Object.freeze({
      mode: "PERSISTENT_MIGRATION_HISTORY",
      historyEnabled: true,
      executionEnabled: true,
      executionCoordinationEnabled: true,
      durableCompletionReceiptsEnabled: true,
      automaticRoutingEnabled: false,
      sourceDeletionEnabled: false,
      activeExecutionCount: this.activeExecutions.size
    });
  }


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

    /*
     * Dependencies remain owned by their original
     * application lifecycle.
     */

    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
  }
