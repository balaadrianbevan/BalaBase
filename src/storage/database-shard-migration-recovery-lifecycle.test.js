
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY LIFECYCLE TESTS
 * Module: Application Startup Recovery Integration
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Test runner: Node.js built-in test runner
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryLifecycle,
  DatabaseShardMigrationRecoveryLifecycleError
} from "./database-shard-migration-recovery-lifecycle.js";

function createRecord(overrides = {}) {
  return {
    planId: "plan-1",
    userId: "user-1",
    projectId: "project-1",
    status: "RUNNING",
    ...overrides
  };
}

function createRecoveryManager(options = {}) {
  const records = options.records || [
    createRecord()
  ];

  const inspections = [];

  return {
    inspections,

    listRecoverableMigrations(userId, projectId) {
      if (options.includeMismatchedRecords === true) {
        // Exercise the lifecycle's fail-closed validation when a
        // provider returns a record outside the requested scope.
        return records;
      }

      return records.filter(record =>
        record.userId === userId &&
        record.projectId === projectId
      );
    },

    async inspectMigration(planId, userId) {
      inspections.push({ planId, userId });

      if (options.inspectMigration) {
        return options.inspectMigration(planId, userId);
      }

      return {
        planId,
        outcome: "VERIFIED_COPY"
      };
    }
  };
}

function createLifecycle(options = {}) {
  const recoveryManager =
    options.recoveryManager ||
    createRecoveryManager();

  const lifecycle =
    new DatabaseShardMigrationRecoveryLifecycle({
      recoveryManager,
      listRecoveryScopes:
        options.listRecoveryScopes ||
        (async () => [
          {
            userId: "user-1",
            projectId: "project-1"
          }
        ]),
      logger: options.logger ?? null
    });

  return {
    lifecycle,
    recoveryManager
  };
}

test("rejects a missing recovery manager", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryLifecycle({
      listRecoveryScopes: async () => []
    }),
    error =>
      error instanceof
        DatabaseShardMigrationRecoveryLifecycleError &&
      error.code === "RECOVERY_MANAGER_REQUIRED"
  );
});

test("rejects a missing recovery scope provider", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryLifecycle({
      recoveryManager: createRecoveryManager()
    }),
    error => error.code === "SCOPE_PROVIDER_REQUIRED"
  );
});

test("rejects an invalid logger", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryLifecycle({
      recoveryManager: createRecoveryManager(),
      listRecoveryScopes: async () => [],
      logger: {}
    }),
    error => error.code === "INVALID_LOGGER"
  );
});

test("starts successfully with no recovery scopes", async () => {
  const { lifecycle } = createLifecycle({
    listRecoveryScopes: async () => []
  });

  const report = await lifecycle.start();

  assert.equal(report.success, true);
  assert.equal(report.scopeCount, 0);
  assert.equal(report.inspectedMigrationCount, 0);
  assert.equal(report.automaticRetryPerformed, false);

  lifecycle.close();
});

test("inspects interrupted migrations during startup", async () => {
  const { lifecycle, recoveryManager } =
    createLifecycle();

  const report = await lifecycle.start();

  assert.equal(report.success, true);
  assert.equal(report.scopeCount, 1);
  assert.equal(report.inspectedMigrationCount, 1);
  assert.equal(report.verifiedCopyCount, 1);

  assert.deepEqual(
    recoveryManager.inspections,
    [{
      planId: "plan-1",
      userId: "user-1"
    }]
  );

  lifecycle.close();
});

test("does not automatically reconcile or retry migrations", async () => {
  const recoveryManager = createRecoveryManager();

  let reconcileCalls = 0;

  recoveryManager.reconcileMigration = async () => {
    reconcileCalls++;
  };

  const { lifecycle } = createLifecycle({
    recoveryManager
  });

  const report = await lifecycle.start();

  assert.equal(reconcileCalls, 0);
  assert.equal(report.automaticRetryPerformed, false);
  assert.equal(report.automaticDeletionPerformed, false);
  assert.equal(report.automaticRoutingChangePerformed, false);

  lifecycle.close();
});

test("inspects multiple projects sequentially", async () => {
  const recoveryManager = createRecoveryManager({
    records: [
      createRecord({
        planId: "plan-1",
        projectId: "project-1"
      }),
      createRecord({
        planId: "plan-2",
        projectId: "project-2"
      })
    ]
  });

  const { lifecycle } = createLifecycle({
    recoveryManager,
    listRecoveryScopes: async () => [
      {
        userId: "user-1",
        projectId: "project-1"
      },
      {
        userId: "user-1",
        projectId: "project-2"
      }
    ]
  });

  const report = await lifecycle.start();

  assert.equal(report.scopeCount, 2);
  assert.equal(report.inspectedMigrationCount, 2);
  assert.equal(report.successfulScopeCount, 2);

  assert.equal(
    recoveryManager.inspections.length,
    2
  );

  lifecycle.close();
});

test("removes duplicate recovery scopes", async () => {
  const { lifecycle, recoveryManager } =
    createLifecycle({
      listRecoveryScopes: async () => [
        {
          userId: "user-1",
          projectId: "project-1"
        },
        {
          userId: "user-1",
          projectId: "project-1"
        }
      ]
    });

  const report = await lifecycle.start();

  assert.equal(report.scopeCount, 1);
  assert.equal(recoveryManager.inspections.length, 1);

  lifecycle.close();
});

test("rejects invalid recovery scope results", async () => {
  const { lifecycle } = createLifecycle({
    listRecoveryScopes: async () => "invalid"
  });

  await assert.rejects(
    lifecycle.start(),
    error => error.code === "INVALID_RECOVERY_SCOPES"
  );

  assert.equal(lifecycle.getStatus().started, false);

  lifecycle.close();
});

test("rejects invalid scope ownership information", async () => {
  const { lifecycle } = createLifecycle({
    listRecoveryScopes: async () => [
      {
        userId: "",
        projectId: "project-1"
      }
    ]
  });

  await assert.rejects(
    lifecycle.start(),
    error => error.code === "INVALID_INPUT"
  );

  lifecycle.close();
});

test("records storage inspection failures without automatic retry", async () => {
  const recoveryManager = createRecoveryManager({
    inspectMigration: async () => {
      const error = new Error("Storage unavailable.");
      error.code = "STORAGE_INSPECTION_FAILED";
      throw error;
    }
  });

  const { lifecycle } = createLifecycle({
    recoveryManager
  });

  const report = await lifecycle.start();

  assert.equal(report.success, true);
  assert.equal(report.inspectionFailureCount, 1);

  assert.equal(
    report.migrationResults[0].inspectionSucceeded,
    false
  );

  assert.equal(
    report.migrationResults[0].automaticRetryPerformed,
    false
  );

  lifecycle.close();
});

test("continues inspecting other migrations after one inspection fails", async () => {
  const recoveryManager = createRecoveryManager({
    records: [
      createRecord({ planId: "plan-1" }),
      createRecord({ planId: "plan-2" })
    ],
    inspectMigration: async planId => {
      if (planId === "plan-1") {
        throw new Error("Inspection failed.");
      }

      return {
        planId,
        outcome: "VERIFIED_COPY"
      };
    }
  });

  const { lifecycle } = createLifecycle({
    recoveryManager
  });

  const report = await lifecycle.start();

  assert.equal(report.inspectedMigrationCount, 2);
  assert.equal(report.inspectionFailureCount, 1);
  assert.equal(report.verifiedCopyCount, 1);

  lifecycle.close();
});

test("reports inconsistent and unknown outcomes", async () => {
  const recoveryManager = createRecoveryManager({
    records: [
      createRecord({ planId: "plan-1" }),
      createRecord({ planId: "plan-2" })
    ],
    inspectMigration: async planId => ({
      planId,
      outcome:
        planId === "plan-1"
          ? "INCONSISTENT"
          : "UNKNOWN"
    })
  });

  const { lifecycle } = createLifecycle({
    recoveryManager
  });

  const report = await lifecycle.start();

  assert.equal(report.inconsistentCount, 1);
  assert.equal(report.unknownCount, 1);

  lifecycle.close();
});

test("rejects history records with mismatched ownership", async () => {
  const recoveryManager = createRecoveryManager({
    includeMismatchedRecords: true,
    records: [
      createRecord({
        userId: "another-user"
      })
    ]
  });

  const { lifecycle } = createLifecycle({
    recoveryManager
  });

  const report = await lifecycle.start();

  assert.equal(report.failedScopeCount, 1);
  assert.equal(report.inspectedMigrationCount, 0);

  lifecycle.close();
});

test("prevents duplicate concurrent startup execution", async () => {
  let releaseScopes;

  const scopePromise = new Promise(resolve => {
    releaseScopes = resolve;
  });

  const { lifecycle } = createLifecycle({
    listRecoveryScopes: () => scopePromise
  });

  const first = lifecycle.start();
  const second = lifecycle.start();

  assert.equal(first, second);

  releaseScopes([]);

  const [firstReport, secondReport] =
    await Promise.all([first, second]);

  assert.equal(firstReport, secondReport);
  assert.equal(firstReport.success, true);

  lifecycle.close();
});

test("returns the previous report after successful startup", async () => {
  let calls = 0;

  const { lifecycle } = createLifecycle({
    listRecoveryScopes: async () => {
      calls++;

      return [{
        userId: "user-1",
        projectId: "project-1"
      }];
    }
  });

  const first = await lifecycle.start();
  const second = await lifecycle.start();

  assert.equal(first, second);
  assert.equal(calls, 1);

  lifecycle.close();
});

test("allows startup retry after scope discovery failure", async () => {
  let calls = 0;

  const { lifecycle } = createLifecycle({
    listRecoveryScopes: async () => {
      calls++;

      if (calls === 1) {
        throw new Error("Temporary failure.");
      }

      return [];
    }
  });

  await assert.rejects(lifecycle.start());

  const report = await lifecycle.start();

  assert.equal(report.success, true);
  assert.equal(calls, 2);

  lifecycle.close();
});

test("reports lifecycle status correctly", async () => {
  const { lifecycle } = createLifecycle();

  const initial = lifecycle.getStatus();

  assert.equal(initial.started, false);
  assert.equal(initial.starting, false);
  assert.equal(initial.inspectionOnly, true);
  assert.equal(initial.automaticRetryEnabled, false);

  await lifecycle.start();

  const completed = lifecycle.getStatus();

  assert.equal(completed.started, true);
  assert.equal(completed.hasStartupReport, true);

  lifecycle.close();
});

test("returns the last startup report", async () => {
  const { lifecycle } = createLifecycle();

  const report = await lifecycle.start();

  assert.equal(lifecycle.getLastReport(), report);

  lifecycle.close();
});

test("logs successful startup inspection", async () => {
  const messages = [];

  const logger = {
    info(message, details) {
      messages.push({ level: "info", message, details });
    },

    error(message, details) {
      messages.push({ level: "error", message, details });
    }
  };

  const { lifecycle } = createLifecycle({
    logger
  });

  await lifecycle.start();

  assert.equal(messages.length, 1);
  assert.equal(messages[0].level, "info");

  lifecycle.close();
});

test("logs startup discovery failure", async () => {
  const messages = [];

  const logger = {
    info(message, details) {
      messages.push({ level: "info", message, details });
    },

    error(message, details) {
      messages.push({ level: "error", message, details });
    }
  };

  const { lifecycle } = createLifecycle({
    logger,
    listRecoveryScopes: async () => {
      throw new Error("Discovery failed.");
    }
  });

  await assert.rejects(lifecycle.start());

  assert.equal(messages.length, 1);
  assert.equal(messages[0].level, "error");

  lifecycle.close();
});

test("closes safely and rejects subsequent operations", () => {
  const { lifecycle } = createLifecycle();

  assert.equal(lifecycle.close().success, true);
  assert.equal(lifecycle.close().alreadyClosed, true);

  assert.throws(
    () => lifecycle.getStatus(),
    error => error.code === "LIFECYCLE_CLOSED"
  );
});

test("prevents closing while startup inspection is active", async () => {
  let releaseScopes;

  const scopePromise = new Promise(resolve => {
    releaseScopes = resolve;
  });

  const { lifecycle } = createLifecycle({
    listRecoveryScopes: () => scopePromise
  });

  const startup = lifecycle.start();

  assert.throws(
    () => lifecycle.close(),
    error => error.code === "STARTUP_INSPECTION_ACTIVE"
  );

  releaseScopes([]);

  const report = await startup;

  assert.equal(report.success, true);
  assert.equal(lifecycle.close().success, true);
});

console.log(
  "BALABASE DATABASE SHARD MIGRATION RECOVERY LIFECYCLE TESTS LOADED"
);
