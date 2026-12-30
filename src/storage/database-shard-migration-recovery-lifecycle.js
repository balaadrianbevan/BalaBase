
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY LIFECYCLE
 * Module: Application Startup Recovery Integration
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Responsibilities:
 * - Inspect interrupted migrations during startup.
 * - Discover recovery scopes through a trusted provider.
 * - Preserve uncertain migration outcomes.
 * - Prevent automatic migration retries.
 * - Prevent automatic deletion and routing changes.
 *
 * This module does not own or close shared dependencies.
 */

import {
  DatabaseShardMigrationRecoveryError
} from "./database-shard-migration-recovery-manager.js";

export class DatabaseShardMigrationRecoveryLifecycleError
  extends Error {
  constructor(
    message,
    code = "RECOVERY_LIFECYCLE_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationRecoveryLifecycleError";
    this.code = code;
  }
}

function validateString(value, label, maximum = 128) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maximum
  ) {
    throw new DatabaseShardMigrationRecoveryLifecycleError(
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

export class DatabaseShardMigrationRecoveryLifecycle {
  constructor(options = {}) {
    const {
      recoveryManager,
      listRecoveryScopes,
      logger = null
    } = options;

    if (
      !recoveryManager ||
      typeof recoveryManager.inspectMigration !== "function" ||
      typeof recoveryManager.listRecoverableMigrations !== "function"
    ) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "A valid migration recovery manager is required.",
        "RECOVERY_MANAGER_REQUIRED"
      );
    }

    if (typeof listRecoveryScopes !== "function") {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "A trusted recovery scope provider is required.",
        "SCOPE_PROVIDER_REQUIRED"
      );
    }

    if (
      logger !== null &&
      (
        typeof logger !== "object" ||
        typeof logger.info !== "function" ||
        typeof logger.error !== "function"
      )
    ) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Logger must provide info and error methods.",
        "INVALID_LOGGER"
      );
    }

    this.recoveryManager = recoveryManager;
    this.listRecoveryScopes = listRecoveryScopes;
    this.logger = logger;

    this.started = false;
    this.starting = false;
    this.closed = false;

    this.startPromise = null;
    this.lastReport = null;
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Recovery lifecycle is closed.",
        "LIFECYCLE_CLOSED"
      );
    }
  }

  validateScope(scope) {
    if (!isPlainObject(scope)) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Invalid recovery scope.",
        "INVALID_RECOVERY_SCOPE"
      );
    }

    return Object.freeze({
      userId: validateString(scope.userId, "user ID"),
      projectId: validateString(scope.projectId, "project ID")
    });
  }

  async discoverScopes() {
    let scopes;

    try {
      scopes = await this.listRecoveryScopes();
    } catch {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Could not discover recovery scopes.",
        "SCOPE_DISCOVERY_FAILED"
      );
    }

    if (!Array.isArray(scopes)) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Recovery scope provider must return an array.",
        "INVALID_RECOVERY_SCOPES"
      );
    }

    const validated = [];
    const seen = new Set();

    for (const item of scopes) {
      const scope = this.validateScope(item);
      const key = `${scope.userId}:${scope.projectId}`;

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      validated.push(scope);
    }

    return validated;
  }

  async inspectScope(scope) {
    const records =
      this.recoveryManager.listRecoverableMigrations(
        scope.userId,
        scope.projectId
      );

    if (!Array.isArray(records)) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Recovery manager returned invalid history records.",
        "INVALID_HISTORY_RESULTS"
      );
    }

    const results = [];

    for (const record of records) {
      if (
        !record ||
        typeof record.planId !== "string" ||
        record.userId !== scope.userId ||
        record.projectId !== scope.projectId
      ) {
        throw new DatabaseShardMigrationRecoveryLifecycleError(
          "Recovery history contains an invalid ownership scope.",
          "HISTORY_SCOPE_MISMATCH"
        );
      }

      try {
        const inspection =
          await this.recoveryManager.inspectMigration(
            record.planId,
            scope.userId
          );

        results.push(
          Object.freeze({
            planId: record.planId,
            status: record.status,
            outcome: inspection.outcome,
            inspectionSucceeded: true,
            automaticRetryPerformed: false
          })
        );
      } catch (error) {
        results.push(
          Object.freeze({
            planId: record.planId,
            status: record.status,
            outcome: "INSPECTION_FAILED",
            inspectionSucceeded: false,
            errorCode:
              typeof error?.code === "string"
                ? error.code
                : "INSPECTION_FAILED",
            automaticRetryPerformed: false
          })
        );
      }
    }

    return results;
  }

  async performStartupInspection() {
    this.ensureOpen();

    if (this.starting) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Startup recovery inspection is already running.",
        "STARTUP_ALREADY_RUNNING"
      );
    }

    this.starting = true;

    const startedAt = new Date().toISOString();

    try {
      const scopes = await this.discoverScopes();

      const scopeResults = [];
      const migrationResults = [];

      /*
       * Sequential processing limits startup pressure
       * and avoids launching uncontrolled parallel inspections.
       */

      for (const scope of scopes) {
        this.ensureOpen();

        try {
          const results = await this.inspectScope(scope);

          scopeResults.push({
            userId: scope.userId,
            projectId: scope.projectId,
            success: true,
            migrationCount: results.length
          });

          migrationResults.push(...results);
        } catch (error) {
          scopeResults.push({
            userId: scope.userId,
            projectId: scope.projectId,
            success: false,
            errorCode:
              typeof error?.code === "string"
                ? error.code
                : "SCOPE_INSPECTION_FAILED"
          });
        }
      }

      const report = Object.freeze({
        success: scopeResults.every(item => item.success),
        mode: "STARTUP_INSPECTION_ONLY",
        startedAt,
        completedAt: new Date().toISOString(),
        scopeCount: scopes.length,
        successfulScopeCount:
          scopeResults.filter(item => item.success).length,
        failedScopeCount:
          scopeResults.filter(item => !item.success).length,
        inspectedMigrationCount: migrationResults.length,
        verifiedCopyCount:
          migrationResults.filter(
            item => item.outcome === "VERIFIED_COPY"
          ).length,
        sourceOnlyCount:
          migrationResults.filter(
            item => item.outcome === "SOURCE_ONLY"
          ).length,
        inconsistentCount:
          migrationResults.filter(
            item => item.outcome === "INCONSISTENT"
          ).length,
        unknownCount:
          migrationResults.filter(
            item => item.outcome === "UNKNOWN"
          ).length,
        inspectionFailureCount:
          migrationResults.filter(
            item => !item.inspectionSucceeded
          ).length,
        automaticRetryPerformed: false,
        automaticDeletionPerformed: false,
        automaticRoutingChangePerformed: false,
        scopeResults,
        migrationResults
      });

      this.lastReport = report;
      this.started = true;

      if (this.logger) {
        this.logger.info(
          "BalaBase migration startup inspection completed.",
          {
            inspectedMigrationCount:
              report.inspectedMigrationCount,
            failedScopeCount:
              report.failedScopeCount,
            inconsistentCount:
              report.inconsistentCount,
            unknownCount:
              report.unknownCount
          }
        );
      }

      return report;
    } catch (error) {
      if (this.logger) {
        this.logger.error(
          "BalaBase migration startup inspection failed.",
          {
            code:
              typeof error?.code === "string"
                ? error.code
                : "STARTUP_INSPECTION_FAILED"
          }
        );
      }

      throw error;
    } finally {
      this.starting = false;
    }
  }

  async start() {
    this.ensureOpen();

    if (this.startPromise) {
      return this.startPromise;
    }

    if (this.started && this.lastReport) {
      return this.lastReport;
    }

    const startupPromise =
      this.performStartupInspection();

    this.startPromise = startupPromise;

    // Keep the exact same promise for concurrent callers while
    // allowing a later retry if startup inspection fails.
    startupPromise.then(
      () => {},
      () => {
        if (this.startPromise === startupPromise) {
          this.startPromise = null;
        }
      }
    );

    return startupPromise;
  }

  getStatus() {
    this.ensureOpen();

    return Object.freeze({
      started: this.started,
      starting: this.starting,
      closed: this.closed,
      inspectionOnly: true,
      automaticRetryEnabled: false,
      automaticDeletionEnabled: false,
      automaticRoutingChangeEnabled: false,
      hasStartupReport: this.lastReport !== null
    });
  }

  getLastReport() {
    this.ensureOpen();

    return this.lastReport;
  }

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    if (this.starting) {
      throw new DatabaseShardMigrationRecoveryLifecycleError(
        "Cannot close while startup inspection is active.",
        "STARTUP_INSPECTION_ACTIVE"
      );
    }

    /*
     * The recovery manager is shared and remains
     * owned by the application dependency container.
     */

    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
}
