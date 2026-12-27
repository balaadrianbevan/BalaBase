
/*
 * BALABASE DATABASE SHARD MIGRATION SERVICES TESTS
 * Module: Safe Service Initialization, Monitoring and Lifecycle
 * Version: 1.1.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Test runner: Node.js built-in test runner
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtemp,
  rm
} from "node:fs/promises";

import {
  tmpdir
} from "node:os";

import {
  join
} from "node:path";

import {
  createDatabaseShardMigrationServices,
  DatabaseShardMigrationServicesError
} from "./database-shard-migration-services.js";

async function createTemporaryDirectory() {
  return mkdtemp(
    join(tmpdir(), "balabase-migration-services-")
  );
}

function createSecurityDependencies() {
  return {
    securityContext: {
      authenticateSession: async () => ({
        userId: "test-user"
      })
    },

    projectAuthorization: {
      requireAccess: async ({
        projectId
      }) => ({
        authorized: true,
        userId: "test-user",
        projectId
      })
    },

    auditWriter: {
      write: async () => ({
        success: true
      })
    }
  };
}

function createOptions(directory) {
  const sourceDatabasePath = join(
    directory,
    "legacy.sqlite"
  );

  return {
    sourceDatabasePath,

    historyDatabasePath: join(
      directory,
      "migration-history.sqlite"
    ),

    sourceShardId: "legacy-source",

    shards: [
      {
        id: "legacy-source",
        databasePath: sourceDatabasePath,
        enabled: true,
        weight: 1
      },
      {
        id: "destination-one",
        databasePath: join(
          directory,
          "destination-one.sqlite"
        ),
        enabled: true,
        weight: 1
      }
    ],

    allowedOrigin: "https://example.test",

    ...createSecurityDependencies()
  };
}

test(
  "requires at least two configured shards",
  () => {
    assert.throws(
      () => createDatabaseShardMigrationServices({
        shards: []
      }),
      error =>
        error instanceof DatabaseShardMigrationServicesError &&
        error.code === "SHARDS_REQUIRED"
    );
  }
);

test(
  "requires a persistent source database path",
  () => {
    assert.throws(
      () => createDatabaseShardMigrationServices({
        shards: [
          {
            id: "source",
            databasePath: ":memory:",
            enabled: true
          },
          {
            id: "destination",
            databasePath: "./destination.sqlite",
            enabled: true
          }
        ],
        sourceShardId: "source",
        sourceDatabasePath: ":memory:"
      }),
      error =>
        error instanceof DatabaseShardMigrationServicesError &&
        error.code === "SOURCE_DATABASE_PATH_REQUIRED"
    );
  }
);

test(
  "requires the source shard path to match the existing database",
  async () => {
    const directory =
      await createTemporaryDirectory();

    try {
      const options = createOptions(directory);

      options.shards[0].databasePath =
        join(directory, "different.sqlite");

      assert.throws(
        () => createDatabaseShardMigrationServices(options),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SOURCE_DATABASE_PATH_MISMATCH"
      );
    } finally {
      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "rejects duplicate database paths",
  async () => {
    const directory =
      await createTemporaryDirectory();

    try {
      const options = createOptions(directory);

      options.shards[1].databasePath =
        options.sourceDatabasePath;

      assert.throws(
        () => createDatabaseShardMigrationServices(options),
        error =>
          error.code === "DUPLICATE_DATABASE_PATH"
      );
    } finally {
      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "rejects a disabled source shard",
  async () => {
    const directory =
      await createTemporaryDirectory();

    try {
      const options = createOptions(directory);

      options.shards[0].enabled = false;

      assert.throws(
        () => createDatabaseShardMigrationServices(options),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SOURCE_SHARD_DISABLED"
      );
    } finally {
      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "requires an enabled destination shard",
  async () => {
    const directory =
      await createTemporaryDirectory();

    try {
      const options = createOptions(directory);

      options.shards[1].enabled = false;

      assert.throws(
        () => createDatabaseShardMigrationServices(options),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "DESTINATION_SHARD_REQUIRED"
      );
    } finally {
      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "initializes services with the legacy source pinned",
  async () => {
    const directory =
      await createTemporaryDirectory();

    let services;

    try {
      const options = createOptions(directory);

      services =
        createDatabaseShardMigrationServices(options);

      assert.equal(
        typeof services.handler,
        "function"
      );

      const status = services.getStatus();

      assert.equal(
        status.mode,
        "LEGACY_SOURCE_PINNED"
      );

      assert.equal(
        status.sourceShardId,
        "legacy-source"
      );

      assert.deepEqual(
        status.destinationShardIds,
        ["destination-one"]
      );

      assert.deepEqual(
        services.backupTargets.map(target => target.id),
        ["migration-history", "migration-execution", "shard-1"]
      );
      assert.deepEqual(
        services.backupTargets[0].requiredTables,
        [
          "shard_migration_history",
          "shard_migration_recovery_claims",
          "shard_migration_recovery_events"
        ]
      );
      assert.deepEqual(
        services.backupTargets[1].requiredTables,
        [
          "shard_migration_execution_epochs",
          "shard_migration_execution_claims",
          "shard_migration_execution_completions"
        ]
      );


      assert.equal(
        status.automaticRoutingEnabled,
        false
      );

      assert.equal(
        status.sourceDeletionEnabled,
        false
      );

      assert.equal(
        status.migrationHistoryEnabled,
        true
      );

      assert.equal(
        status.migrationExecutionEnabled,
        true
      );

      assert.equal(
        status.activeExecutions,
        0
      );

      const health =
        await services.checkConnection();

      assert.equal(
        health.connected,
        true
      );

      assert.equal(
        health.totalShards,
        2
      );

      assert.equal(
        health.healthyShards,
        2
      );
    } finally {
      if (services) {
        services.close();
      }

      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

/*
 * MONITORING INTEGRATION TESTS
 */

test(
  "initializes and exposes the read-only migration monitor",
  async () => {
    const directory =
      await createTemporaryDirectory();

    let services;

    try {
      services =
        createDatabaseShardMigrationServices(
          createOptions(directory)
        );

      assert.ok(services.monitor);

      assert.equal(
        typeof services.monitor.getProjectReport,
        "function"
      );

      assert.equal(
        typeof services.monitor.getMigrationReport,
        "function"
      );

      assert.equal(
        typeof services.monitor.getShardHealthReport,
        "function"
      );

      assert.equal(
        typeof services.monitor.getSystemReport,
        "function"
      );

      const status = services.getStatus();

      assert.equal(
        status.migrationMonitoringEnabled,
        true
      );
    } finally {
      if (services) {
        services.close();
      }

      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "exposes project monitoring reports",
  async () => {
    const directory =
      await createTemporaryDirectory();

    let services;

    try {
      services =
        createDatabaseShardMigrationServices(
          createOptions(directory)
        );

      assert.equal(
        typeof services.getProjectMonitoringReport,
        "function"
      );

      const report =
        services.getProjectMonitoringReport({
          userId: "test-user",
          projectId: "test-project",
          limit: 10,
          offset: 0
        });

      assert.ok(
        report &&
        typeof report === "object"
      );
    } finally {
      if (services) {
        services.close();
      }

      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "exposes individual migration monitoring reports",
  async () => {
    const directory =
      await createTemporaryDirectory();

    let services;

    try {
      services =
        createDatabaseShardMigrationServices(
          createOptions(directory)
        );

      assert.equal(
        typeof services.getMigrationMonitoringReport,
        "function"
      );
    } finally {
      if (services) {
        services.close();
      }

      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "provides shard health monitoring",
  async () => {
    const directory =
      await createTemporaryDirectory();

    let services;

    try {
      services =
        createDatabaseShardMigrationServices(
          createOptions(directory)
        );

      const report =
        await services.getShardHealthReport();

      assert.ok(
        report &&
        typeof report === "object"
      );
    } finally {
      if (services) {
        services.close();
      }

      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "provides combined migration monitoring",
  async () => {
    const directory =
      await createTemporaryDirectory();

    let services;

    try {
      services =
        createDatabaseShardMigrationServices(
          createOptions(directory)
        );

      const report =
        await services.getMonitoringReport();

      assert.ok(
        report &&
        typeof report === "object"
      );
    } finally {
      if (services) {
        services.close();
      }

      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "rejects monitoring operations after services close",
  async () => {
    const directory =
      await createTemporaryDirectory();

    try {
      const services =
        createDatabaseShardMigrationServices(
          createOptions(directory)
        );

      services.close();

      assert.throws(
        () => services.getProjectMonitoringReport({
          userId: "test-user",
          projectId: "test-project"
        }),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );

      assert.throws(
        () => services.getMigrationMonitoringReport({
          planId: "test-plan",
          userId: "test-user"
        }),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );

      assert.throws(
        () => services.getStatus(),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );

      assert.throws(
        () => services.checkConnection(),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );

      await assert.rejects(
        services.getShardHealthReport(),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );

      await assert.rejects(
        services.getMonitoringReport(),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );
    } finally {
      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);

/*
 * SERVICE LIFECYCLE TESTS
 */

test(
  "closes services safely and rejects later status checks",
  async () => {
    const directory =
      await createTemporaryDirectory();

    try {
      const services =
        createDatabaseShardMigrationServices(
          createOptions(directory)
        );

      const firstClose = services.close();

      assert.equal(
        firstClose.success,
        true
      );

      assert.equal(
        firstClose.alreadyClosed,
        false
      );

      const secondClose = services.close();

      assert.equal(
        secondClose.success,
        true
      );

      assert.equal(
        secondClose.alreadyClosed,
        true
      );

      assert.throws(
        () => services.getStatus(),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );

      assert.throws(
        () => services.checkConnection(),
        error =>
          error instanceof DatabaseShardMigrationServicesError &&
          error.code === "SERVICES_CLOSED"
      );
    } finally {
      await rm(directory, {
        recursive: true,
        force: true
      });
    }
  }
);
