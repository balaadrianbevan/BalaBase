
/*
 * BALABASE DATABASE SHARD MIGRATION SERVICES
 * Module: Safe Migration Services and Monitoring
 * Version: 1.2.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * RESPONSIBILITIES:
 * - Initialize independent shard databases.
 * - Pin migration source to the existing database.
 * - Initialize migration planning and execution.
 * - Initialize persistent migration history.
 * - Initialize authenticated migration API.
 * - Connect authenticated read-only monitoring endpoints.
 *
 * SAFETY:
 * - Existing database remains the pinned source.
 * - Destination databases use independent paths.
 * - No automatic routing changes.
 * - No source data deletion.
 * - No automatic source retirement.
 * - Monitoring cannot execute migrations.
 */

import { resolve } from "node:path";

import {
  DatabaseShardedStorageAdapter
} from "./database-sharded-storage-adapter.js";

import {
  DatabaseShardMigrationManager
} from "./database-shard-migration-manager.js";

import {
  DatabaseShardMigrationExecutor
} from "./database-shard-migration-executor.js";

import {
  DatabaseShardMigrationHistory
} from "./database-shard-migration-history.js";

import {
  DatabaseShardMigrationExecutionCoordinator
} from "./database-shard-migration-execution-coordinator.js";

import {
  DatabaseShardMigrationHistoryIntegration
} from "./database-shard-migration-history-integration.js";

import {
  DatabaseShardMigrationMonitor
} from "./database-shard-migration-monitor.js";

import {
  createDatabaseShardMigrationApi
} from "../api/database-shard-migration-api.js";

export class DatabaseShardMigrationServicesError
  extends Error {
  constructor(
    message,
    code = "MIGRATION_SERVICES_ERROR"
  ) {
    super(message);
    this.name = "DatabaseShardMigrationServicesError";
    this.code = code;
  }
}

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 128
  ) {
    throw new DatabaseShardMigrationServicesError(
      `Invalid ${label}.`,
      "INVALID_CONFIGURATION"
    );
  }

  return value.trim();
}

function closeQuietly(service) {
  try {
    service?.close?.();
  } catch {
    // Preserve the original initialization failure.
  }
}

export function createDatabaseShardMigrationServices(
  options = {}
) {
  const {
    shards,
    sourceShardId,
    sourceDatabasePath,
    historyDatabasePath =
      "./data/balabase-migration-history.sqlite",
    executionCoordinatorDatabasePath =
      `${historyDatabasePath}.execution.sqlite`,
    securityContext,
    projectAuthorization,
    auditWriter,
    allowedOrigin,
    cookieName = "balabase_session"
  } = options;

  if (
    !Array.isArray(shards) ||
    shards.length < 2
  ) {
    throw new DatabaseShardMigrationServicesError(
      "At least two configured shards are required.",
      "SHARDS_REQUIRED"
    );
  }

  const trustedSourceId = validateId(
    sourceShardId,
    "source shard ID"
  );

  if (
    typeof sourceDatabasePath !== "string" ||
    !sourceDatabasePath.trim() ||
    sourceDatabasePath === ":memory:"
  ) {
    throw new DatabaseShardMigrationServicesError(
      "A persistent existing source database path is required.",
      "SOURCE_DATABASE_PATH_REQUIRED"
    );
  }

  if (
    typeof historyDatabasePath !== "string" ||
    !historyDatabasePath.trim()
  ) {
    throw new DatabaseShardMigrationServicesError(
      "A persistent migration history path is required.",
      "HISTORY_DATABASE_PATH_REQUIRED"
    );
  }

  const sourcePath = resolve(sourceDatabasePath);

  const sourceConfig = shards.find(
    shard => shard?.id === trustedSourceId
  );

  if (!sourceConfig) {
    throw new DatabaseShardMigrationServicesError(
      "The configured source shard does not exist.",
      "SOURCE_SHARD_NOT_FOUND"
    );
  }

  if (
    typeof sourceConfig.databasePath !== "string" ||
    resolve(sourceConfig.databasePath) !== sourcePath
  ) {
    throw new DatabaseShardMigrationServicesError(
      "The source shard path must match the existing database path.",
      "SOURCE_DATABASE_PATH_MISMATCH"
    );
  }

  let shardedAdapter = null;
  let migrationExecutor = null;
  let historyStore = null;
  let executionCoordinator = null;
  let historyIntegration = null;
  let migrationMonitor = null;

  try {
    /*
     * Initialize separate SQLite connections.
     *
     * The source shard points to the existing database.
     * Every destination shard must use a different path.
     */

    shardedAdapter =
      new DatabaseShardedStorageAdapter({
        shards
      });

    shardedAdapter.ensureOpen();

    const sourceShard =
      shardedAdapter.shardManager.getShard(
        trustedSourceId
      );

    if (!sourceShard || sourceShard.enabled !== true) {
      throw new DatabaseShardMigrationServicesError(
        "The existing source shard must be enabled.",
        "SOURCE_SHARD_DISABLED"
      );
    }

    const destinationShards =
      shardedAdapter.shardManager
        .listShards()
        .filter(
          shard =>
            shard.id !== trustedSourceId &&
            shard.enabled === true
        );

    if (destinationShards.length === 0) {
      throw new DatabaseShardMigrationServicesError(
        "At least one enabled destination shard is required.",
        "DESTINATION_SHARD_REQUIRED"
      );
    }

    /*
     * Migration-only adapter.
     *
     * Always resolves the source to the existing
     * legacy database.
     *
     * This prevents weighted routing from accidentally
     * selecting an empty destination as the source.
     *
     * This adapter does not change application routing.
     */

    const migrationAdapter = Object.freeze({
      adapters: shardedAdapter.adapters,

      shardManager: shardedAdapter.shardManager,

      ensureOpen() {
        shardedAdapter.ensureOpen();
      },

      getShardForProject(userId, projectId) {
        validateId(userId, "user ID");
        validateId(projectId, "project ID");

        shardedAdapter.ensureOpen();

        return Object.freeze({
          shardId: trustedSourceId
        });
      }
    });

    /*
     * Migration planning.
     */

    const migrationManager =
      new DatabaseShardMigrationManager({
        shardedAdapter: migrationAdapter
      });

    /*
     * Transactional migration executor.
     */

    migrationExecutor =
      new DatabaseShardMigrationExecutor({
        migrationManager
      });

    /*
     * Persistent migration history.
     */

    historyStore =
      new DatabaseShardMigrationHistory({
        databasePath: historyDatabasePath
      });

    /*
     * Durable execution ownership.
     *
     * Keep claims and fencing epochs in a separate persistent
     * SQLite database so process restarts cannot silently forget
     * an active migration owner.
     */

    if (
      typeof executionCoordinatorDatabasePath !== "string" ||
      !executionCoordinatorDatabasePath.trim() ||
      resolve(executionCoordinatorDatabasePath) ===
        resolve(historyDatabasePath)
    ) {
      throw new DatabaseShardMigrationServicesError(
        "A separate persistent execution coordinator database path is required.",
        "EXECUTION_COORDINATOR_PATH_REQUIRED"
      );
    }

    executionCoordinator =
      new DatabaseShardMigrationExecutionCoordinator({
        databasePath: executionCoordinatorDatabasePath
      });

    /*
     * Persistent history integration.
     */

    historyIntegration =
      new DatabaseShardMigrationHistoryIntegration({
        migrationManager,
        migrationExecutor,
        historyStore,
        coordinator: executionCoordinator
      });

    /*
     * Read-only migration monitor.
     *
     * The monitor receives the real history integration
     * and real sharded storage adapter.
     *
     * It does not own or close those dependencies.
     */

    migrationMonitor =
      new DatabaseShardMigrationMonitor({
        migrationIntegration: historyIntegration,
        shardedAdapter,
        sourceShardId: trustedSourceId
      });

    /*
     * Authenticated HTTP API.
     *
     * Monitoring is connected through the monitor option.
     * All monitoring access remains authenticated,
     * project-authorized and audit-logged.
     */

    const migrationHandler =
      createDatabaseShardMigrationApi({
        migrationIntegration: historyIntegration,
        monitor: migrationMonitor,
        securityContext,
        projectAuthorization,
        auditWriter,
        allowedOrigin,
        cookieName
      });

    let closed = false;

    function ensureOpen() {
      if (closed) {
        throw new DatabaseShardMigrationServicesError(
          "Migration services are closed.",
          "SERVICES_CLOSED"
        );
      }
    }

    function getStatus() {
      ensureOpen();

      return Object.freeze({
        mode: "LEGACY_SOURCE_PINNED",

        sourceShardId: trustedSourceId,

        destinationShardIds:
          destinationShards.map(
            shard => shard.id
          ),

        migrationHistoryEnabled: true,
        migrationExecutionEnabled: true,
        migrationMonitoringEnabled: true,

        automaticRoutingEnabled: false,
        sourceDeletionEnabled: false,

        activeExecutions:
          historyIntegration.getStatus()
            .activeExecutionCount
      });
    }

    function checkConnection() {
      ensureOpen();

      return shardedAdapter.checkConnection();
    }

    /*
     * Read-only monitoring access.
     *
     * Callers must supply trusted user IDs obtained
     * from the authenticated server-side context.
     */

    function getProjectMonitoringReport(input) {
      ensureOpen();

      return migrationMonitor.getProjectReport(input);
    }

    function getMigrationMonitoringReport(input) {
      ensureOpen();

      return migrationMonitor.getMigrationReport(input);
    }

    async function getShardHealthReport() {
      ensureOpen();

      return migrationMonitor.getShardHealthReport();
    }

    async function getMonitoringReport() {
      ensureOpen();

      return migrationMonitor.getSystemReport();
    }

    /*
     * Lifecycle.
     *
     * Dependants are closed before their underlying
     * databases.
     */

    function close() {
      if (closed) {
        return {
          success: true,
          alreadyClosed: true
        };
      }

      const integrationStatus =
        historyIntegration.getStatus();

      if (integrationStatus.activeExecutionCount > 0) {
        throw new DatabaseShardMigrationServicesError(
          "Cannot close migration services while execution is active.",
          "ACTIVE_MIGRATIONS"
        );
      }

      /*
       * Close the monitor first.
       * It does not close its dependencies.
       */

      migrationMonitor.close();

      /*
       * Close history integration and executor
       * before their persistent storage.
       */

      historyIntegration.close();
      migrationExecutor.close();
      executionCoordinator.close();
      historyStore.close();

      const adapterResult =
        shardedAdapter.close();

      if (adapterResult.success !== true) {
        throw new DatabaseShardMigrationServicesError(
          "One or more shard databases could not be closed.",
          "SHARD_SHUTDOWN_FAILED"
        );
      }

      closed = true;

      return {
        success: true,
        alreadyClosed: false
      };
    }

    const backupTargets = [
      {
        id: "migration-history",
        adapter: { database: historyStore.database },
        sourcePath: historyDatabasePath,
        requiredTables: [
          "shard_migration_history",
          "shard_migration_recovery_claims",
          "shard_migration_recovery_events"
        ]
      },
      {
        id: "migration-execution",
        adapter: { database: executionCoordinator.database },
        sourcePath: executionCoordinatorDatabasePath,
        requiredTables: [
          "shard_migration_execution_epochs",
          "shard_migration_execution_claims",
          "shard_migration_execution_completions"
        ]
      },
      ...shards
        .filter(shard => shard.id !== trustedSourceId)
        .map((shard, index) => ({
          id: `shard-${index + 1}`,
          adapter: shardedAdapter.adapters.get(shard.id),
          sourcePath: shard.databasePath,
          requiredTables: [
            "database_collections",
            "database_records"
          ]
        }))
    ];

    return Object.freeze({
      handler: migrationHandler,

      monitor: migrationMonitor,

      backupTargets,

      getStatus,
      checkConnection,

      getProjectMonitoringReport,
      getMigrationMonitoringReport,
      getShardHealthReport,
      getMonitoringReport,

      close
    });

  } catch (error) {
    /*
     * Close initialized dependencies in reverse order.
     */

    closeQuietly(migrationMonitor);
    closeQuietly(historyIntegration);
    closeQuietly(migrationExecutor);
    closeQuietly(executionCoordinator);
    closeQuietly(historyStore);
    closeQuietly(shardedAdapter);

    if (
      error instanceof DatabaseShardMigrationServicesError
    ) {
      throw error;
    }

    throw new DatabaseShardMigrationServicesError(
      `Migration service initialization failed: ${error.message}`,
      error.code || "MIGRATION_INITIALIZATION_FAILED"
    );
  }
}
