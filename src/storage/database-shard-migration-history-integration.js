
/*
 * BALABASE DATABASE SHARD MIGRATION HISTORY INTEGRATION
 * Module: Migration Executor and Persistent History Integration
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Integrates:
 * - DatabaseShardMigrationManager
 * - DatabaseShardMigrationExecutor
 * - DatabaseShardMigrationHistory
 *
 * Records migration planning, execution, verification
 * and failure outcomes in persistent SQLite history.
 *
 * Source records are preserved.
 * Automatic routing changes are disabled.
 */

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
      historyStore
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

    this.migrationManager = migrationManager;
    this.migrationExecutor = migrationExecutor;
    this.historyStore = historyStore;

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
      this.migrationExecutor.closed === true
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
        `Could not persist migration planning history: ${error.message}`,
        "HISTORY_CREATE_FAILED"
      );
    }
  }

  /*
   * Executes a previously planned migration.
   *
   * userId must be obtained from trusted authentication
   * context by the calling API.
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
     * Persist RUNNING before executing any data transfer.
     * If persistence fails, execution does not begin.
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
      const result =
        await this.migrationExecutor.executeMigration(id);

      if (result.status !== "COPIED_AND_VERIFIED") {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          "Executor returned an unexpected migration status.",
          "UNEXPECTED_EXECUTION_STATUS"
        );
      }

      if (
        result.planId !== id ||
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

      /*
       * Persist successful verification.
       */

      const updatedHistory = this.historyStore.update(
        id,
        ownerId,
        {
          status: "COPIED_AND_VERIFIED",
          collectionCount: result.collectionCount,
          recordCount: result.recordCount,
          checksum: result.checksum,
          startedAt: result.startedAt,
          completedAt: result.completedAt,
          errorCode: null,
          errorMessage: null
        }
      );

      return Object.freeze({
        success: true,
        result,
        history: updatedHistory
      });
    } catch (error) {
      /*
       * Inspect the executor's own recorded outcome.
       * Never assume a failed call means that the
       * destination transaction was rolled back.
       */

      const executionStatus =
        this.migrationExecutor.getExecutionStatus(id);

      const uncertain =
        executionStatus?.status ===
        "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN";

      const failureStatus = uncertain
        ? "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
        : "FAILED";

      const errorCode =
        executionStatus?.errorCode ||
        error.code ||
        "MIGRATION_EXECUTION_FAILED";

      const errorMessage =
        typeof error.message === "string"
          ? error.message.slice(0, 2000)
          : "Migration execution failed.";

      try {
        this.historyStore.update(
          id,
          ownerId,
          {
            status: failureStatus,
            errorCode,
            errorMessage,
            startedAt,
            completedAt: new Date().toISOString()
          }
        );
      } catch (historyError) {
        throw new DatabaseShardMigrationHistoryIntegrationError(
          `Migration failed and its failure history could not be persisted: ${historyError.message}`,
          "FAILURE_HISTORY_PERSISTENCE_FAILED"
        );
      }

      throw new DatabaseShardMigrationHistoryIntegrationError(
        errorMessage,
        uncertain
          ? "DESTINATION_COMMIT_UNCERTAIN"
          : "MIGRATION_EXECUTION_FAILED"
      );
    } finally {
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
      mode: "PERSISTENT_MIGRATION_HISTORY",
      historyEnabled: true,
      executionEnabled: true,
      automaticRoutingEnabled: false,
      sourceDeletionEnabled: false,
      activeExecutionCount: this.activeExecutions.size
    });
  }

  /*
   * Closes this integration wrapper only.
   * The manager, executor and history store remain
   * owned by their original application lifecycle.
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
