
/*
 * BALABASE DATABASE SHARD MIGRATION MONITOR
 * Module: Read-Only Migration and Shard Health Monitoring
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * RESPONSIBILITIES:
 * - Monitor migration history.
 * - Report project migration summaries.
 * - Report individual migration status.
 * - Monitor configured shard connectivity.
 * - Identify source and destination shard health.
 *
 * SECURITY:
 * - Read-only monitoring.
 * - Trusted user ownership enforced by migration integration.
 * - No cross-project history access.
 * - No database paths or credentials exposed.
 * - No migration execution.
 * - No routing changes.
 * - No source deletion.
 */

export class DatabaseShardMigrationMonitorError
  extends Error {
  constructor(
    message,
    code = "MIGRATION_MONITOR_ERROR"
  ) {
    super(message);

    this.name =
      "DatabaseShardMigrationMonitorError";

    this.code = code;
  }
}

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;

const VALID_STATUSES = new Set([
  "PLANNED",
  "RUNNING",
  "COPIED_AND_VERIFIED",
  "FAILED",
  "CANCELLED",
  "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
]);

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 128
  ) {
    throw new DatabaseShardMigrationMonitorError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value.trim();
}

function validateInteger(
  value,
  label,
  minimum,
  maximum
) {
  if (
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new DatabaseShardMigrationMonitorError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value;
}

function emptyStatusCounts() {
  return {
    PLANNED: 0,
    RUNNING: 0,
    COPIED_AND_VERIFIED: 0,
    FAILED: 0,
    CANCELLED: 0,
    DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN: 0,
    UNKNOWN: 0
  };
}

function createSafeHistoryRecord(history) {
  if (
    !history ||
    typeof history !== "object"
  ) {
    throw new DatabaseShardMigrationMonitorError(
      "Invalid migration history record.",
      "INVALID_HISTORY_RECORD"
    );
  }

  const status = VALID_STATUSES.has(history.status)
    ? history.status
    : "UNKNOWN";

  return Object.freeze({
    planId: history.planId,
    projectId: history.projectId,

    sourceShardId:
      history.sourceShardId,

    destinationShardId:
      history.destinationShardId,

    status,

    collectionCount:
      history.collectionCount,

    recordCount:
      history.recordCount,

    errorCode:
      history.errorCode || null,

    createdAt:
      history.createdAt,

    startedAt:
      history.startedAt,

    completedAt:
      history.completedAt,

    updatedAt:
      history.updatedAt,

    progressAvailable: false,
    progressPercentage: null
  });
}

export class DatabaseShardMigrationMonitor {
  constructor(options = {}) {
    if (
      !options ||
      typeof options !== "object"
    ) {
      throw new DatabaseShardMigrationMonitorError(
        "Valid monitor options are required.",
        "INVALID_OPTIONS"
      );
    }

    const {
      migrationIntegration,
      shardedAdapter,
      sourceShardId
    } = options;

    if (
      !migrationIntegration ||
      typeof migrationIntegration.listProjectHistory !== "function" ||
      typeof migrationIntegration.countProjectHistory !== "function" ||
      typeof migrationIntegration.getMigrationHistory !== "function" ||
      typeof migrationIntegration.getStatus !== "function"
    ) {
      throw new DatabaseShardMigrationMonitorError(
        "A valid migration history integration is required.",
        "INVALID_MIGRATION_INTEGRATION"
      );
    }

    if (
      !shardedAdapter ||
      typeof shardedAdapter.checkConnection !== "function" ||
      !shardedAdapter.shardManager ||
      typeof shardedAdapter.shardManager.listShards !== "function" ||
      typeof shardedAdapter.shardManager.getStatus !== "function"
    ) {
      throw new DatabaseShardMigrationMonitorError(
        "A valid sharded storage adapter is required.",
        "INVALID_SHARDED_ADAPTER"
      );
    }

    this.migrationIntegration =
      migrationIntegration;

    this.shardedAdapter =
      shardedAdapter;

    this.sourceShardId =
      validateId(
        sourceShardId,
        "source shard ID"
      );

    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      throw new DatabaseShardMigrationMonitorError(
        "Migration monitor is closed.",
        "MONITOR_CLOSED"
      );
    }

    this.migrationIntegration.ensureOpen?.();
    this.shardedAdapter.ensureOpen?.();
  }

  /*
   * PROJECT MIGRATION REPORT
   *
   * History is retrieved using the trusted
   * user ID and project ID.
   *
   * Ownership enforcement remains inside
   * DatabaseShardMigrationHistoryIntegration.
   */

  getProjectReport(input = {}) {
    this.ensureOpen();

    if (
      !input ||
      typeof input !== "object"
    ) {
      throw new DatabaseShardMigrationMonitorError(
        "Project monitoring input is required.",
        "INVALID_INPUT"
      );
    }

    const userId =
      validateId(input.userId, "user ID");

    const projectId =
      validateId(input.projectId, "project ID");

    const limit =
      input.limit === undefined
        ? DEFAULT_PAGE_SIZE
        : validateInteger(
            input.limit,
            "page size",
            1,
            MAX_PAGE_SIZE
          );

    const offset =
      input.offset === undefined
        ? 0
        : validateInteger(
            input.offset,
            "page offset",
            0,
            Number.MAX_SAFE_INTEGER
          );

    const total =
      this.migrationIntegration.countProjectHistory(
        userId,
        projectId
      );

    const history =
      this.migrationIntegration.listProjectHistory(
        userId,
        projectId,
        {
          limit,
          offset
        }
      );

    if (!Array.isArray(history)) {
      throw new DatabaseShardMigrationMonitorError(
        "Migration history returned an invalid result.",
        "INVALID_HISTORY_RESULT"
      );
    }

    const records =
      history.map(createSafeHistoryRecord);

    const pageStatusCounts =
      emptyStatusCounts();

    for (const record of records) {
      pageStatusCounts[record.status]++;
    }

    return Object.freeze({
      success: true,

      projectId,

      summary: Object.freeze({
        totalMigrations: total,
        returnedMigrations: records.length,
        offset,
        limit,

        hasMore:
          offset + records.length < total,

        pageStatusCounts:
          Object.freeze(pageStatusCounts)
      }),

      migrations: Object.freeze(records)
    });
  }

  /*
   * INDIVIDUAL MIGRATION REPORT
   *
   * The history integration verifies ownership.
   * Another user's migration cannot be retrieved
   * through this method.
   */

  getMigrationReport(input = {}) {
    this.ensureOpen();

    if (
      !input ||
      typeof input !== "object"
    ) {
      throw new DatabaseShardMigrationMonitorError(
        "Migration monitoring input is required.",
        "INVALID_INPUT"
      );
    }

    const planId =
      validateId(input.planId, "plan ID");

    const userId =
      validateId(input.userId, "user ID");

    const history =
      this.migrationIntegration.getMigrationHistory(
        planId,
        userId
      );

    if (!history) {
      throw new DatabaseShardMigrationMonitorError(
        "Migration history was not found.",
        "HISTORY_NOT_FOUND"
      );
    }

    return Object.freeze({
      success: true,

      migration:
        createSafeHistoryRecord(history)
    });
  }

  /*
   * SHARD HEALTH REPORT
   *
   * Performs read-only connection checks.
   * Does not modify shard configuration.
   */

  async getShardHealthReport() {
    this.ensureOpen();

    const configuredShards =
      this.shardedAdapter.shardManager.listShards();

    const shardManagerStatus =
      this.shardedAdapter.shardManager.getStatus();

    if (
      !Array.isArray(configuredShards)
    ) {
      throw new DatabaseShardMigrationMonitorError(
        "Shard configuration is unavailable.",
        "SHARD_CONFIGURATION_UNAVAILABLE"
      );
    }

    let connectionResult;

    try {
      connectionResult =
        await this.shardedAdapter.checkConnection();
    } catch {
      connectionResult = {
        connected: false,
        shards: []
      };
    }

    const connectionById = new Map(
      (
        Array.isArray(connectionResult?.shards)
          ? connectionResult.shards
          : []
      ).map(item => [
        item.shardId,
        item
      ])
    );

    const shards = configuredShards.map(shard => {
      const health =
        connectionById.get(shard.id);

      return Object.freeze({
        shardId: shard.id,

        enabled:
          shard.enabled === true,

        weight:
          shard.weight,

        connected:
          shard.enabled === true &&
          health?.connected === true,

        skipped:
          health?.skipped === true
      });
    });

    const sourceShard =
      shards.find(
        shard =>
          shard.shardId === this.sourceShardId
      );

    const sourceAvailable =
      sourceShard?.enabled === true &&
      sourceShard?.connected === true;

    const enabledShards =
      shards.filter(
        shard => shard.enabled
      );

    const healthyShards =
      enabledShards.filter(
        shard => shard.connected
      );

    return Object.freeze({
      success: sourceAvailable &&
        healthyShards.length === enabledShards.length,

      sourceShardId:
        this.sourceShardId,

      sourceAvailable,

      summary: Object.freeze({
        totalShards:
          shardManagerStatus.totalShards,

        activeShards:
          shardManagerStatus.activeShards,

        disabledShards:
          shardManagerStatus.disabledShards,

        healthyShards:
          healthyShards.length,

        unhealthyShards:
          enabledShards.length - healthyShards.length
      }),

      shards: Object.freeze(shards),

      monitoringOnly: true,

      automaticRoutingEnabled: false,

      sourceDeletionEnabled: false
    });
  }

  /*
   * COMPLETE MONITORING REPORT
   *
   * Combines migration service status
   * and live shard connectivity.
   */

  async getSystemReport() {
    this.ensureOpen();

    const [
      migrationStatus,
      shardHealth
    ] = await Promise.all([
      Promise.resolve(
        this.migrationIntegration.getStatus()
      ),

      this.getShardHealthReport()
    ]);

    const healthy =
      shardHealth.success === true;

    return Object.freeze({
      success: healthy,

      status: healthy
        ? "operational"
        : "degraded",

      migration: Object.freeze({
        mode: migrationStatus.mode,

        historyEnabled:
          migrationStatus.historyEnabled === true,

        executionEnabled:
          migrationStatus.executionEnabled === true,

        activeExecutions:
          migrationStatus.activeExecutionCount,

        automaticRoutingEnabled: false,

        sourceDeletionEnabled: false
      }),

      shardHealth,

      monitoringOnly: true
    });
  }

  /*
   * LIFECYCLE
   *
   * The monitor does not own or close
   * the underlying database connections.
   */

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
