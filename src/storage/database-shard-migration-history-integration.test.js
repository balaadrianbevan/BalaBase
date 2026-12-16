
/*
 * BALABASE DATABASE SHARD MIGRATION HISTORY INTEGRATION TESTS
 * Module: Migration History Integration Test Suite
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests persistent migration history integration,
 * execution tracking, ownership isolation and lifecycle.
 *
 * Uses controlled test doubles.
 * Does not modify production database records.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DatabaseShardMigrationHistoryIntegration,
  DatabaseShardMigrationHistoryIntegrationError
} from "./database-shard-migration-history-integration.js";


const OWNER = "user-001";
const OTHER_OWNER = "user-002";
const PROJECT = "project-001";
const PLAN_ID = "plan-001";


function createPlan(overrides = {}) {
  return {
    planId: PLAN_ID,
    userId: OWNER,
    projectId: PROJECT,
    sourceShardId: "shard-a",
    destinationShardId: "shard-b",
    mode: "COPY_AND_VERIFY",
    createdAt: "2026-12-16T10:00:00.000Z",
    expiresAt: "2026-12-16T11:00:00.000Z",
    sourceChecksum: "source-checksum",
    destinationConflictCount: 0,
    readyForCopy: true,
    collectionCount: 5,
    recordCount: 100,
    ...overrides
  };
}


function createExecutionResult(overrides = {}) {
  return {
    status: "COPIED_AND_VERIFIED",
    planId: PLAN_ID,
    sourceShardId: "shard-a",
    destinationShardId: "shard-b",
    sourcePreserved: true,
    routingChanged: false,
    collectionCount: 5,
    recordCount: 100,
    checksum: "verified-checksum",
    startedAt: "2026-12-16T10:01:00.000Z",
    completedAt: "2026-12-16T10:05:00.000Z",
    ...overrides
  };
}


function createHistoryStore(options = {}) {
  const records = new Map();

  return {
    closed: false,
    records,
    failCreate: false,
    failUpdate: false,

    create(input) {
      if (this.failCreate) {
        throw new Error("History creation failed.");
      }

      if (records.has(input.planId)) {
        throw new Error("Duplicate history record.");
      }

      const now = new Date().toISOString();

      const record = Object.freeze({
        id: `history-${records.size + 1}`,
        planId: input.planId,
        userId: input.userId,
        projectId: input.projectId,
        sourceShardId: input.sourceShardId,
        destinationShardId: input.destinationShardId,
        status: input.status,
        collectionCount: 0,
        recordCount: 0,
        checksum: null,
        errorCode: null,
        errorMessage: null,
        metadata: input.metadata ?? null,
        metadataJson: JSON.stringify(input.metadata ?? null),
        createdAt: now,
        startedAt: null,
        completedAt: null,
        updatedAt: now
      });

      records.set(input.planId, record);

      return record;
    },

    getByPlanId(planId, userId) {
      const record = records.get(planId);

      if (!record || record.userId !== userId) {
        return null;
      }

      return record;
    },

    update(planId, userId, changes) {
      if (this.failUpdate) {
        throw new Error("History update failed.");
      }

      const existing = this.getByPlanId(
        planId,
        userId
      );

      if (!existing) {
        const error = new Error("History not found.");
        error.code = "HISTORY_NOT_FOUND";
        throw error;
      }

      const updated = Object.freeze({
        ...existing,
        ...changes,
        updatedAt: new Date().toISOString()
      });

      records.set(planId, updated);

      return updated;
    },

    listByProject(userId, projectId, options = {}) {
      const limit = options.limit ?? 25;
      const offset = options.offset ?? 0;

      return [...records.values()]
        .filter(record =>
          record.userId === userId &&
          record.projectId === projectId
        )
        .slice(offset, offset + limit);
    },

    countByProject(userId, projectId) {
      return [...records.values()].filter(record =>
        record.userId === userId &&
        record.projectId === projectId
      ).length;
    }
  };
}


function createManager(options = {}) {
  const plans = new Map();

  return {
    plans,
    closed: false,

    async planMigration(input) {
      const plan = createPlan({
        ...input,
        planId: input.planId || PLAN_ID
      });

      plans.set(plan.planId, plan);

      return plan;
    },

    getPlan(planId) {
      return plans.get(planId) || null;
    },

    cancelPlan(planId) {
      const plan = plans.get(planId);

      if (!plan) {
        return {
          success: false
        };
      }

      plans.delete(planId);

      return {
        success: true
      };
    },

    ensureOpen() {
      if (this.closed) {
        throw new Error("Manager closed.");
      }
    }
  };
}


function createExecutor(manager, options = {}) {
  let executionStatus = null;

  return {
    manager,
    closed: false,
    executionCount: 0,

    async executeMigration(planId) {
      this.executionCount++;

      if (options.execute) {
        const result = await options.execute(planId);

        if (result?.status) {
          executionStatus = {
            status: result.status
          };
        }

        return result;
      }

      executionStatus = {
        status: "COPIED_AND_VERIFIED"
      };

      return createExecutionResult({
        planId
      });
    },

    getExecutionStatus() {
      return executionStatus;
    },

    ensureOpen() {
      if (this.closed) {
        throw new Error("Executor closed.");
      }
    }
  };
}


function createIntegration(options = {}) {
  const manager = options.manager || createManager();

  const executor = options.executor ||
    createExecutor(manager, options.executorOptions);

  const historyStore = options.historyStore ||
    createHistoryStore();

  const integration =
    new DatabaseShardMigrationHistoryIntegration({
      migrationManager: manager,
      migrationExecutor: executor,
      historyStore
    });

  return {
    integration,
    manager,
    executor,
    historyStore
  };
}


function assertIntegrationError(callback, expectedCode) {
  assert.throws(
    callback,
    error =>
      error instanceof
        DatabaseShardMigrationHistoryIntegrationError &&
      error.code === expectedCode
  );
}


async function assertAsyncIntegrationError(
  callback,
  expectedCode
) {
  await assert.rejects(
    callback,
    error =>
      error instanceof
        DatabaseShardMigrationHistoryIntegrationError &&
      error.code === expectedCode
  );
}


function deferred() {
  let resolve;
  let reject;

  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return {
    promise,
    resolve,
    reject
  };
}


// --------------------------------------------------
// 1. CONSTRUCTION AND DEPENDENCY VALIDATION
// --------------------------------------------------

test("creates migration history integration", () => {
  const fixture = createIntegration();

  assert.ok(fixture.integration);
  assert.equal(fixture.integration.closed, false);
});


test("requires a migration manager", () => {
  assertIntegrationError(
    () => new DatabaseShardMigrationHistoryIntegration({
      migrationExecutor: {},
      historyStore: createHistoryStore()
    }),
    "MIGRATION_MANAGER_REQUIRED"
  );
});


test("rejects an invalid migration manager", () => {
  assertIntegrationError(
    () => new DatabaseShardMigrationHistoryIntegration({
      migrationManager: {},
      migrationExecutor: {},
      historyStore: createHistoryStore()
    }),
    "INVALID_MIGRATION_MANAGER"
  );
});


test("requires a migration executor", () => {
  const manager = createManager();

  assertIntegrationError(
    () => new DatabaseShardMigrationHistoryIntegration({
      migrationManager: manager,
      historyStore: createHistoryStore()
    }),
    "MIGRATION_EXECUTOR_REQUIRED"
  );
});


test("rejects an invalid migration executor", () => {
  const manager = createManager();

  assertIntegrationError(
    () => new DatabaseShardMigrationHistoryIntegration({
      migrationManager: manager,
      migrationExecutor: {
        manager
      },
      historyStore: createHistoryStore()
    }),
    "INVALID_MIGRATION_EXECUTOR"
  );
});


test("rejects an executor using another migration manager", () => {
  const manager = createManager();
  const otherManager = createManager();

  const executor = createExecutor(otherManager);

  assertIntegrationError(
    () => new DatabaseShardMigrationHistoryIntegration({
      migrationManager: manager,
      migrationExecutor: executor,
      historyStore: createHistoryStore()
    }),
    "MIGRATION_MANAGER_MISMATCH"
  );
});


test("requires a persistent history store", () => {
  const manager = createManager();
  const executor = createExecutor(manager);

  assertIntegrationError(
    () => new DatabaseShardMigrationHistoryIntegration({
      migrationManager: manager,
      migrationExecutor: executor
    }),
    "HISTORY_STORE_REQUIRED"
  );
});


test("rejects an invalid history store", () => {
  const manager = createManager();
  const executor = createExecutor(manager);

  assertIntegrationError(
    () => new DatabaseShardMigrationHistoryIntegration({
      migrationManager: manager,
      migrationExecutor: executor,
      historyStore: {}
    }),
    "INVALID_HISTORY_STORE"
  );
});


// --------------------------------------------------
// 2. MIGRATION PLANNING
// --------------------------------------------------

test("creates a migration plan and persistent history", async () => {
  const fixture = createIntegration();

  const result = await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT,
    sourceShardId: "shard-a",
    destinationShardId: "shard-b"
  });

  assert.equal(result.plan.planId, PLAN_ID);

  assert.equal(
    result.history.status,
    "PLANNED"
  );

  assert.equal(
    result.history.userId,
    OWNER
  );

  assert.equal(
    result.history.projectId,
    PROJECT
  );

  assert.equal(
    result.history.sourceShardId,
    "shard-a"
  );

  assert.equal(
    result.history.destinationShardId,
    "shard-b"
  );
});


test("stores migration plan metadata", async () => {
  const fixture = createIntegration();

  const result = await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  assert.equal(
    result.history.metadata.sourceChecksum,
    "source-checksum"
  );

  assert.equal(
    result.history.metadata.readyForCopy,
    true
  );
});


test("rejects migration planning without a user ID", async () => {
  const fixture = createIntegration();

  await assertAsyncIntegrationError(
    () => fixture.integration.planMigration({
      projectId: PROJECT
    }),
    "INVALID_USER_ID"
  );
});


test("rejects invalid migration planning input", async () => {
  const fixture = createIntegration();

  await assertAsyncIntegrationError(
    () => fixture.integration.planMigration(null),
    "INVALID_INPUT"
  );
});


test("cancels a plan if persistent history creation fails", async () => {
  const historyStore = createHistoryStore();
  historyStore.failCreate = true;

  const fixture = createIntegration({
    historyStore
  });

  await assertAsyncIntegrationError(
    () => fixture.integration.planMigration({
      userId: OWNER,
      projectId: PROJECT
    }),
    "HISTORY_CREATE_FAILED"
  );

  assert.equal(
    fixture.manager.getPlan(PLAN_ID),
    null
  );
});


// --------------------------------------------------
// 3. SUCCESSFUL MIGRATION EXECUTION
// --------------------------------------------------

test("executes a migration and records verified history", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  const result =
    await fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    );

  assert.equal(result.success, true);

  assert.equal(
    result.history.status,
    "COPIED_AND_VERIFIED"
  );

  assert.equal(
    result.history.collectionCount,
    5
  );

  assert.equal(
    result.history.recordCount,
    100
  );

  assert.equal(
    result.history.checksum,
    "verified-checksum"
  );

  assert.equal(
    result.result.sourcePreserved,
    true
  );

  assert.equal(
    result.result.routingChanged,
    false
  );
});


test("persists RUNNING status before execution", async () => {
  let observedStatus = null;

  const manager = createManager();

  const historyStore = createHistoryStore();

  const executor = createExecutor(manager, {
    execute: async () => {
      observedStatus = historyStore.getByPlanId(
        PLAN_ID,
        OWNER
      ).status;

      return createExecutionResult();
    }
  });

  const fixture = createIntegration({
    manager,
    executor,
    historyStore
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await fixture.integration.executeMigration(
    PLAN_ID,
    OWNER
  );

  assert.equal(observedStatus, "RUNNING");
});


test("does not execute if RUNNING history cannot be persisted", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  fixture.historyStore.failUpdate = true;

  await assert.rejects(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    )
  );

  assert.equal(
    fixture.executor.executionCount,
    0
  );
});


// --------------------------------------------------
// 4. EXECUTION FAILURE HANDLING
// --------------------------------------------------

test("records ordinary migration failures", async () => {
  const manager = createManager();

  const executor = createExecutor(manager, {
    execute: async () => {
      throw new Error("Test migration failure.");
    }
  });

  const fixture = createIntegration({
    manager,
    executor
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await assertAsyncIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "MIGRATION_EXECUTION_FAILED"
  );

  const history = fixture.historyStore.getByPlanId(
    PLAN_ID,
    OWNER
  );

  assert.equal(history.status, "FAILED");

  assert.equal(
    history.errorMessage,
    "Test migration failure."
  );
});


test("records uncertain destination commit outcomes", async () => {
  const manager = createManager();

  const executor = createExecutor(manager, {
    execute: async () => {
      throw new Error(
        "Source transaction outcome uncertain."
      );
    }
  });

  executor.getExecutionStatus = () => ({
    status:
      "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
  });

  const fixture = createIntegration({
    manager,
    executor
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await assertAsyncIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "DESTINATION_COMMIT_UNCERTAIN"
  );

  const history = fixture.historyStore.getByPlanId(
    PLAN_ID,
    OWNER
  );

  assert.equal(
    history.status,
    "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
  );
});


test("records failure if executor returns an unexpected status", async () => {
  const manager = createManager();

  const executor = createExecutor(manager, {
    execute: async () => ({
      status: "FAILED"
    })
  });

  const fixture = createIntegration({
    manager,
    executor
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await assertAsyncIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "MIGRATION_EXECUTION_FAILED"
  );

  assert.equal(
    fixture.historyStore.getByPlanId(
      PLAN_ID,
      OWNER
    ).status,
    "FAILED"
  );
});


test("rejects execution results that claim routing changed", async () => {
  const manager = createManager();

  const executor = createExecutor(manager, {
    execute: async () => createExecutionResult({
      routingChanged: true
    })
  });

  const fixture = createIntegration({
    manager,
    executor
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await assertAsyncIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "MIGRATION_EXECUTION_FAILED"
  );
});


test("rejects execution results that do not preserve source data", async () => {
  const manager = createManager();

  const executor = createExecutor(manager, {
    execute: async () => createExecutionResult({
      sourcePreserved: false
    })
  });

  const fixture = createIntegration({
    manager,
    executor
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await assertAsyncIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "MIGRATION_EXECUTION_FAILED"
  );
});


// --------------------------------------------------
// 5. OWNERSHIP AND PROJECT ISOLATION
// --------------------------------------------------

test("prevents another user from accessing migration history", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  assertIntegrationError(
    () => fixture.integration.getMigrationHistory(
      PLAN_ID,
      OTHER_OWNER
    ),
    "HISTORY_NOT_FOUND"
  );
});


test("prevents another user from executing a migration", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  assertIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OTHER_OWNER
    ),
    "HISTORY_NOT_FOUND"
  );

  assert.equal(
    fixture.executor.executionCount,
    0
  );
});


test("rejects mismatched migration ownership", async () => {
  const manager = createManager();

  const historyStore = createHistoryStore();

  const executor = createExecutor(manager);

  const fixture = createIntegration({
    manager,
    executor,
    historyStore
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  manager.plans.set(
    PLAN_ID,
    createPlan({
      userId: OTHER_OWNER
    })
  );

  assertIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "OWNERSHIP_MISMATCH"
  );
});


test("rejects mismatched project assignments", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  fixture.manager.plans.set(
    PLAN_ID,
    createPlan({
      projectId: "another-project"
    })
  );

  assertIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "PROJECT_MISMATCH"
  );
});


test("rejects mismatched shard assignments", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  fixture.manager.plans.set(
    PLAN_ID,
    createPlan({
      destinationShardId: "shard-c"
    })
  );

  assertIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "SHARD_ASSIGNMENT_MISMATCH"
  );
});


// --------------------------------------------------
// 6. CANCELLATION
// --------------------------------------------------

test("cancels a planned migration and records history", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  const result = fixture.integration.cancelMigration(
    PLAN_ID,
    OWNER
  );

  assert.equal(result.success, true);

  assert.equal(
    result.history.status,
    "CANCELLED"
  );

  assert.equal(
    fixture.manager.getPlan(PLAN_ID),
    null
  );
});


test("prevents another user from cancelling a migration", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  assertIntegrationError(
    () => fixture.integration.cancelMigration(
      PLAN_ID,
      OTHER_OWNER
    ),
    "HISTORY_NOT_FOUND"
  );

  assert.ok(
    fixture.manager.getPlan(PLAN_ID)
  );
});


test("prevents cancellation after migration execution", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await fixture.integration.executeMigration(
    PLAN_ID,
    OWNER
  );

  assertIntegrationError(
    () => fixture.integration.cancelMigration(
      PLAN_ID,
      OWNER
    ),
    "INVALID_MIGRATION_STATE"
  );
});


// --------------------------------------------------
// 7. HISTORY RETRIEVAL AND PAGINATION
// --------------------------------------------------

test("retrieves migration history by plan ID", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  const history =
    fixture.integration.getMigrationHistory(
      PLAN_ID,
      OWNER
    );

  assert.equal(history.planId, PLAN_ID);
  assert.equal(history.userId, OWNER);
});


test("lists migration history for a project", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  const results =
    fixture.integration.listProjectHistory(
      OWNER,
      PROJECT,
      {
        limit: 10,
        offset: 0
      }
    );

  assert.equal(results.length, 1);
  assert.equal(results[0].planId, PLAN_ID);
});


test("counts migration history for a project", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  assert.equal(
    fixture.integration.countProjectHistory(
      OWNER,
      PROJECT
    ),
    1
  );
});


// --------------------------------------------------
// 8. DUPLICATE AND CONCURRENT EXECUTION
// --------------------------------------------------

test("prevents duplicate execution while migration is active", async () => {
  const gate = deferred();
  const started = deferred();

  const manager = createManager();

  const executor = createExecutor(manager, {
    execute: async () => {
      started.resolve();

      await gate.promise;

      return createExecutionResult();
    }
  });

  const fixture = createIntegration({
    manager,
    executor
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  const firstExecution =
    fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    );

  await started.promise;

  assertIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "MIGRATION_ALREADY_RUNNING"
  );

  gate.resolve();

  await firstExecution;

  assert.equal(executor.executionCount, 1);
});


test("prevents a second execution after successful completion", async () => {
  const fixture = createIntegration();

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  await fixture.integration.executeMigration(
    PLAN_ID,
    OWNER
  );

  assertIntegrationError(
    () => fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    ),
    "INVALID_MIGRATION_STATE"
  );

  assert.equal(
    fixture.executor.executionCount,
    1
  );
});


// --------------------------------------------------
// 9. INTEGRATION STATUS AND LIFECYCLE
// --------------------------------------------------

test("reports migration integration status", () => {
  const fixture = createIntegration();

  const status = fixture.integration.getStatus();

  assert.equal(
    status.mode,
    "PERSISTENT_MIGRATION_HISTORY"
  );

  assert.equal(status.historyEnabled, true);
  assert.equal(status.executionEnabled, true);
  assert.equal(status.automaticRoutingEnabled, false);
  assert.equal(status.sourceDeletionEnabled, false);
  assert.equal(status.activeExecutionCount, 0);
});


test("closes integration safely", () => {
  const fixture = createIntegration();

  const result = fixture.integration.close();

  assert.equal(result.success, true);
  assert.equal(result.alreadyClosed, false);
  assert.equal(fixture.integration.closed, true);
});


test("handles repeated integration close calls", () => {
  const fixture = createIntegration();

  fixture.integration.close();

  const result = fixture.integration.close();

  assert.equal(result.success, true);
  assert.equal(result.alreadyClosed, true);
});


test("rejects operations after integration is closed", () => {
  const fixture = createIntegration();

  fixture.integration.close();

  assertIntegrationError(
    () => fixture.integration.getMigrationHistory(
      PLAN_ID,
      OWNER
    ),
    "INTEGRATION_CLOSED"
  );

  assertIntegrationError(
    () => fixture.integration.getStatus(),
    "INTEGRATION_CLOSED"
  );
});


test("does not close while migrations are executing", async () => {
  const gate = deferred();
  const started = deferred();

  const manager = createManager();

  const executor = createExecutor(manager, {
    execute: async () => {
      started.resolve();

      await gate.promise;

      return createExecutionResult();
    }
  });

  const fixture = createIntegration({
    manager,
    executor
  });

  await fixture.integration.planMigration({
    userId: OWNER,
    projectId: PROJECT
  });

  const execution =
    fixture.integration.executeMigration(
      PLAN_ID,
      OWNER
    );

  await started.promise;

  assertIntegrationError(
    () => fixture.integration.close(),
    "ACTIVE_MIGRATIONS"
  );

  gate.resolve();

  await execution;

  assert.equal(
    fixture.integration.close().success,
    true
  );
});


// --------------------------------------------------
// 10. DEPENDENCY LIFECYCLE
// --------------------------------------------------

test("rejects operations when history store is closed", () => {
  const fixture = createIntegration();

  fixture.historyStore.closed = true;

  assertIntegrationError(
    () => fixture.integration.getStatus(),
    "DEPENDENCY_CLOSED"
  );
});


test("rejects operations when executor is closed", () => {
  const fixture = createIntegration();

  fixture.executor.closed = true;

  assertIntegrationError(
    () => fixture.integration.getStatus(),
    "DEPENDENCY_CLOSED"
  );
});


console.log(
  "BALABASE DATABASE SHARD MIGRATION HISTORY INTEGRATION TESTS LOADED"
);
