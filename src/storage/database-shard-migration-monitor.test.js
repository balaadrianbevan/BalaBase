
/*
 * BALABASE DATABASE SHARD MIGRATION MONITOR TESTS
 * Module: Read-Only Monitoring and Shard Health
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationMonitor,
  DatabaseShardMigrationMonitorError
} from "./database-shard-migration-monitor.js";

function createFixtures() {
  const historyRecords = [
    {
      planId: "plan-001",
      projectId: "project-001",
      userId: "user-001",
      sourceShardId: "shard-primary",
      destinationShardId: "shard-secondary",
      status: "COPIED_AND_VERIFIED",
      collectionCount: 3,
      recordCount: 100,
      createdAt: 1000,
      startedAt: 1100,
      completedAt: 1200,
      updatedAt: 1200
    },
    {
      planId: "plan-002",
      projectId: "project-001",
      userId: "user-001",
      sourceShardId: "shard-primary",
      destinationShardId: "shard-tertiary",
      status: "FAILED",
      collectionCount: 2,
      recordCount: 50,
      errorCode: "COPY_FAILED",
      createdAt: 2000,
      startedAt: 2100,
      completedAt: null,
      updatedAt: 2200
    },
    {
      planId: "plan-003",
      projectId: "project-002",
      userId: "user-002",
      sourceShardId: "shard-primary",
      destinationShardId: "shard-secondary",
      status: "RUNNING",
      collectionCount: 1,
      recordCount: 20,
      createdAt: 3000,
      startedAt: 3100,
      completedAt: null,
      updatedAt: 3200
    }
  ];

  const calls = {
    list: 0,
    count: 0,
    get: 0,
    connection: 0,
    execution: 0,
    routing: 0,
    deletion: 0
  };

  const migrationIntegration = {
    ensureOpen() {},

    getStatus() {
      return {
        mode: "monitoring",
        historyEnabled: true,
        executionEnabled: false,
        activeExecutionCount: 0
      };
    },

    countProjectHistory(userId, projectId) {
      calls.count++;

      return historyRecords.filter(
        record =>
          record.userId === userId &&
          record.projectId === projectId
      ).length;
    },

    listProjectHistory(
      userId,
      projectId,
      options
    ) {
      calls.list++;

      return historyRecords
        .filter(
          record =>
            record.userId === userId &&
            record.projectId === projectId
        )
        .slice(
          options.offset,
          options.offset + options.limit
        );
    },

    getMigrationHistory(planId, userId) {
      calls.get++;

      return historyRecords.find(
        record =>
          record.planId === planId &&
          record.userId === userId
      ) || null;
    },

    executeMigration() {
      calls.execution++;

      throw new Error(
        "Monitoring must never execute migrations."
      );
    },

    changeRouting() {
      calls.routing++;

      throw new Error(
        "Monitoring must never change routing."
      );
    },

    deleteSource() {
      calls.deletion++;

      throw new Error(
        "Monitoring must never delete source data."
      );
    }
  };

  const shards = [
    {
      id: "shard-primary",
      enabled: true,
      weight: 100
    },
    {
      id: "shard-secondary",
      enabled: true,
      weight: 0
    },
    {
      id: "shard-tertiary",
      enabled: false,
      weight: 0
    }
  ];

  const shardedAdapter = {
    ensureOpen() {},

    shardManager: {
      listShards() {
        return shards;
      },

      getStatus() {
        return {
          totalShards: 3,
          activeShards: 2,
          disabledShards: 1
        };
      }
    },

    async checkConnection() {
      calls.connection++;

      return {
        connected: true,

        shards: [
          {
            shardId: "shard-primary",
            connected: true
          },
          {
            shardId: "shard-secondary",
            connected: true
          }
        ]
      };
    }
  };

  const monitor =
    new DatabaseShardMigrationMonitor({
      migrationIntegration,
      shardedAdapter,
      sourceShardId: "shard-primary"
    });

  return {
    monitor,
    migrationIntegration,
    shardedAdapter,
    calls,
    historyRecords
  };
}

test(
  "monitor initializes with valid dependencies",
  () => {
    const { monitor } = createFixtures();

    assert.ok(
      monitor instanceof DatabaseShardMigrationMonitor
    );

    assert.equal(monitor.closed, false);
  }
);

test(
  "monitor rejects missing migration integration",
  () => {
    assert.throws(
      () => new DatabaseShardMigrationMonitor({
        shardedAdapter: {
          checkConnection() {},
          shardManager: {
            listShards() {
              return [];
            },
            getStatus() {
              return {};
            }
          }
        },
        sourceShardId: "shard-primary"
      }),
      DatabaseShardMigrationMonitorError
    );
  }
);

test(
  "monitor rejects invalid source shard ID",
  () => {
    const {
      migrationIntegration,
      shardedAdapter
    } = createFixtures();

    assert.throws(
      () => new DatabaseShardMigrationMonitor({
        migrationIntegration,
        shardedAdapter,
        sourceShardId: ""
      }),
      {
        code: "INVALID_INPUT"
      }
    );
  }
);

test(
  "project report returns only the requested user's project history",
  () => {
    const { monitor } = createFixtures();

    const result = monitor.getProjectReport({
      userId: "user-001",
      projectId: "project-001"
    });

    assert.equal(result.success, true);
    assert.equal(result.projectId, "project-001");

    assert.equal(
      result.summary.totalMigrations,
      2
    );

    assert.equal(
      result.migrations.length,
      2
    );

    for (const record of result.migrations) {
      assert.equal(
        record.projectId,
        "project-001"
      );
    }
  }
);

test(
  "project report supports pagination",
  () => {
    const { monitor } = createFixtures();

    const firstPage = monitor.getProjectReport({
      userId: "user-001",
      projectId: "project-001",
      limit: 1,
      offset: 0
    });

    const secondPage = monitor.getProjectReport({
      userId: "user-001",
      projectId: "project-001",
      limit: 1,
      offset: 1
    });

    assert.equal(
      firstPage.migrations.length,
      1
    );

    assert.equal(
      secondPage.migrations.length,
      1
    );

    assert.notEqual(
      firstPage.migrations[0].planId,
      secondPage.migrations[0].planId
    );

    assert.equal(
      firstPage.summary.hasMore,
      true
    );

    assert.equal(
      secondPage.summary.hasMore,
      false
    );
  }
);

test(
  "project report calculates migration status counts",
  () => {
    const { monitor } = createFixtures();

    const result = monitor.getProjectReport({
      userId: "user-001",
      projectId: "project-001"
    });

    assert.equal(
      result.summary.pageStatusCounts.COPIED_AND_VERIFIED,
      1
    );

    assert.equal(
      result.summary.pageStatusCounts.FAILED,
      1
    );

    assert.equal(
      result.summary.pageStatusCounts.RUNNING,
      0
    );
  }
);

test(
  "project report rejects invalid pagination",
  () => {
    const { monitor } = createFixtures();

    assert.throws(
      () => monitor.getProjectReport({
        userId: "user-001",
        projectId: "project-001",
        limit: 101
      }),
      {
        code: "INVALID_INPUT"
      }
    );

    assert.throws(
      () => monitor.getProjectReport({
        userId: "user-001",
        projectId: "project-001",
        offset: -1
      }),
      {
        code: "INVALID_INPUT"
      }
    );
  }
);

test(
  "individual migration report returns authorized history",
  () => {
    const { monitor } = createFixtures();

    const result = monitor.getMigrationReport({
      planId: "plan-001",
      userId: "user-001"
    });

    assert.equal(result.success, true);

    assert.equal(
      result.migration.planId,
      "plan-001"
    );

    assert.equal(
      result.migration.status,
      "COPIED_AND_VERIFIED"
    );
  }
);

test(
  "individual migration report denies another user's history",
  () => {
    const { monitor } = createFixtures();

    assert.throws(
      () => monitor.getMigrationReport({
        planId: "plan-001",
        userId: "user-002"
      }),
      {
        code: "HISTORY_NOT_FOUND"
      }
    );
  }
);

test(
  "migration history does not expose database paths",
  () => {
    const { monitor } = createFixtures();

    const result = monitor.getMigrationReport({
      planId: "plan-001",
      userId: "user-001"
    });

    const serialized =
      JSON.stringify(result);

    assert.equal(
      serialized.includes("databasePath"),
      false
    );

    assert.equal(
      serialized.includes("password"),
      false
    );

    assert.equal(
      serialized.includes("credentials"),
      false
    );
  }
);

test(
  "shard health reports the original source shard",
  async () => {
    const { monitor } = createFixtures();

    const result =
      await monitor.getShardHealthReport();

    assert.equal(
      result.sourceShardId,
      "shard-primary"
    );

    assert.equal(
      result.sourceAvailable,
      true
    );

    assert.equal(
      result.monitoringOnly,
      true
    );
  }
);

test(
  "shard health identifies disabled shards",
  async () => {
    const { monitor } = createFixtures();

    const result =
      await monitor.getShardHealthReport();

    const disabled =
      result.shards.find(
        shard =>
          shard.shardId === "shard-tertiary"
      );

    assert.equal(disabled.enabled, false);
    assert.equal(disabled.connected, false);
  }
);

test(
  "shard health detects unavailable source",
  async () => {
    const {
      monitor,
      shardedAdapter
    } = createFixtures();

    shardedAdapter.checkConnection =
      async () => ({
        connected: false,
        shards: [
          {
            shardId: "shard-primary",
            connected: false
          }
        ]
      });

    const result =
      await monitor.getShardHealthReport();

    assert.equal(
      result.sourceAvailable,
      false
    );

    assert.equal(
      result.success,
      false
    );
  }
);

test(
  "system report combines migration and shard health",
  async () => {
    const { monitor } = createFixtures();

    const result =
      await monitor.getSystemReport();

    assert.equal(result.success, true);
    assert.equal(result.status, "operational");

    assert.equal(
      result.monitoringOnly,
      true
    );

    assert.equal(
      result.migration.automaticRoutingEnabled,
      false
    );

    assert.equal(
      result.migration.sourceDeletionEnabled,
      false
    );
  }
);

test(
  "monitoring never executes migrations or changes routing",
  async () => {
    const {
      monitor,
      calls
    } = createFixtures();

    monitor.getProjectReport({
      userId: "user-001",
      projectId: "project-001"
    });

    monitor.getMigrationReport({
      planId: "plan-001",
      userId: "user-001"
    });

    await monitor.getShardHealthReport();
    await monitor.getSystemReport();

    assert.equal(calls.execution, 0);
    assert.equal(calls.routing, 0);
    assert.equal(calls.deletion, 0);
  }
);

test(
  "monitor closes without closing underlying services",
  () => {
    const {
      monitor,
      migrationIntegration,
      shardedAdapter
    } = createFixtures();

    const result = monitor.close();

    assert.equal(result.success, true);
    assert.equal(monitor.closed, true);

    assert.equal(
      typeof migrationIntegration.close,
      "undefined"
    );

    assert.equal(
      typeof shardedAdapter.close,
      "undefined"
    );
  }
);

test(
  "closed monitor rejects further operations",
  () => {
    const { monitor } = createFixtures();

    monitor.close();

    assert.throws(
      () => monitor.getProjectReport({
        userId: "user-001",
        projectId: "project-001"
      }),
      {
        code: "MONITOR_CLOSED"
      }
    );
  }
);

test(
  "monitor close is safe when called more than once",
  () => {
    const { monitor } = createFixtures();

    monitor.close();

    const result = monitor.close();

    assert.equal(result.success, true);
    assert.equal(result.alreadyClosed, true);
  }
);
