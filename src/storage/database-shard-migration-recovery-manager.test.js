
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY MANAGER TESTS
 * Module: Persistent Migration Recovery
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
  DatabaseShardMigrationRecoveryManager,
  DatabaseShardMigrationRecoveryError
} from "./database-shard-migration-recovery-manager.js";

function createHistory(overrides = {}) {
  return {
    id: "history-1",
    planId: "plan-1",
    userId: "user-1",
    projectId: "project-1",
    sourceShardId: "shard-a",
    destinationShardId: "shard-b",
    status: "RUNNING",
    checksum: "expected-checksum",
    metadata: {},
    errorCode: null,
    errorMessage: null,
    completedAt: null,
    ...overrides
  };
}

function createHistoryStore(initialHistory = createHistory()) {
  const records = new Map();

  records.set(initialHistory.planId, {
    ...initialHistory
  });

  return {
    closed: false,

    getByPlanId(planId, userId) {
      const record = records.get(planId);

      if (!record || record.userId !== userId) {
        return null;
      }

      return { ...record };
    },

    listByProject(userId, projectId) {
      return [...records.values()]
        .filter(record =>
          record.userId === userId &&
          record.projectId === projectId
        )
        .map(record => ({ ...record }));
    },

    update(planId, userId, changes) {
      const record = records.get(planId);

      if (!record || record.userId !== userId) {
        throw new Error("History not found.");
      }

      const updated = {
        ...record,
        ...changes
      };

      records.set(planId, updated);

      return { ...updated };
    },

    add(record) {
      records.set(record.planId, { ...record });
    },

    getRecord(planId) {
      const record = records.get(planId);

      return record ? { ...record } : null;
    }
  };
}

function createEvidence(overrides = {}) {
  return {
    sourceExists: true,
    destinationExists: true,
    sourceChecksum: "expected-checksum",
    destinationChecksum: "expected-checksum",
    sourcePreserved: true,
    routingChanged: false,
    ...overrides
  };
}

function createManager(options = {}) {
  const historyStore =
    options.historyStore || createHistoryStore();

  const inspectStorage =
    options.inspectStorage ||
    (async () => createEvidence());

  const authorizeRecovery =
    options.authorizeRecovery ||
    (async () => true);

  const manager = new DatabaseShardMigrationRecoveryManager({
    historyStore,
    inspectStorage,
    authorizeRecovery
  });

  return {
    manager,
    historyStore
  };
}

test("rejects missing history store", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryManager({
      inspectStorage: async () => createEvidence(),
      authorizeRecovery: async () => true
    }),
    error =>
      error instanceof DatabaseShardMigrationRecoveryError &&
      error.code === "HISTORY_STORE_REQUIRED"
  );
});

test("rejects missing storage inspector", () => {
  const historyStore = createHistoryStore();

  assert.throws(
    () => new DatabaseShardMigrationRecoveryManager({
      historyStore,
      authorizeRecovery: async () => true
    }),
    error =>
      error.code === "STORAGE_INSPECTOR_REQUIRED"
  );
});

test("rejects missing authorization function", () => {
  const historyStore = createHistoryStore();

  assert.throws(
    () => new DatabaseShardMigrationRecoveryManager({
      historyStore,
      inspectStorage: async () => createEvidence()
    }),
    error =>
      error.code === "AUTHORIZER_REQUIRED"
  );
});

test("inspects and identifies a verified migration copy", async () => {
  const { manager } = createManager();

  const result = await manager.inspectMigration(
    "plan-1",
    "user-1"
  );

  assert.equal(result.outcome, "VERIFIED_COPY");
  assert.equal(result.safeToDeclareVerified, true);
  assert.equal(result.automaticRetryAllowed, false);
  assert.equal(result.automaticDeletionAllowed, false);
  assert.equal(result.automaticRoutingChangeAllowed, false);

  manager.close();
});

test("identifies a source-only migration without retrying", async () => {
  const { manager } = createManager({
    inspectStorage: async () => createEvidence({
      destinationExists: false,
      destinationChecksum: null
    })
  });

  const result = await manager.inspectMigration(
    "plan-1",
    "user-1"
  );

  assert.equal(result.outcome, "SOURCE_ONLY");
  assert.equal(result.safeToDeclareNotCopied, true);
  assert.equal(result.automaticRetryAllowed, false);

  manager.close();
});

test("detects inconsistent destination checksums", async () => {
  const { manager } = createManager({
    inspectStorage: async () => createEvidence({
      destinationChecksum: "different-checksum"
    })
  });

  const result = await manager.inspectMigration(
    "plan-1",
    "user-1"
  );

  assert.equal(result.outcome, "INCONSISTENT");

  manager.close();
});

test("keeps incomplete storage evidence unknown", async () => {
  const { manager } = createManager({
    inspectStorage: async () => createEvidence({
      sourceChecksum: null,
      destinationChecksum: null
    })
  });

  const result = await manager.inspectMigration(
    "plan-1",
    "user-1"
  );

  assert.equal(result.outcome, "UNKNOWN");
  assert.equal(result.safeToDeclareVerified, false);
  assert.equal(result.safeToDeclareNotCopied, false);

  manager.close();
});

test("rejects recovery inspection for another user", async () => {
  const { manager } = createManager();

  await assert.rejects(
    manager.inspectMigration("plan-1", "another-user"),
    error => error.code === "HISTORY_NOT_FOUND"
  );

  manager.close();
});

test("rejects inspection when migration is not recoverable", async () => {
  const historyStore = createHistoryStore(
    createHistory({
      status: "COPIED_AND_VERIFIED"
    })
  );

  const { manager } = createManager({
    historyStore
  });

  await assert.rejects(
    manager.inspectMigration("plan-1", "user-1"),
    error => error.code === "NOT_RECOVERABLE"
  );

  manager.close();
});

test("rejects reconciliation without explicit authorization", async () => {
  const { manager, historyStore } = createManager({
    authorizeRecovery: async () => false
  });

  await assert.rejects(
    manager.reconcileMigration("plan-1", "user-1"),
    error => error.code === "RECOVERY_NOT_AUTHORIZED"
  );

  assert.equal(
    historyStore.getRecord("plan-1").status,
    "RUNNING"
  );

  manager.close();
});

test("reconciles verified copy into persistent history", async () => {
  const { manager, historyStore } = createManager();

  const result = await manager.reconcileMigration(
    "plan-1",
    "user-1"
  );

  const saved = historyStore.getRecord("plan-1");

  assert.equal(result.success, true);
  assert.equal(result.outcome, "VERIFIED_COPY");
  assert.equal(saved.status, "COPIED_AND_VERIFIED");
  assert.equal(saved.checksum, "expected-checksum");
  assert.equal(
    saved.metadata.recovery.outcome,
    "VERIFIED_COPY"
  );
  assert.equal(result.automaticRetryPerformed, false);
  assert.equal(result.sourceDeletionPerformed, false);
  assert.equal(result.routingChanged, false);

  manager.close();
});

test("records source-only recovery as failed without retrying", async () => {
  const { manager, historyStore } = createManager({
    inspectStorage: async () => createEvidence({
      destinationExists: false,
      destinationChecksum: null
    })
  });

  const result = await manager.reconcileMigration(
    "plan-1",
    "user-1"
  );

  const saved = historyStore.getRecord("plan-1");

  assert.equal(result.outcome, "SOURCE_ONLY");
  assert.equal(saved.status, "FAILED");
  assert.equal(saved.errorCode, "RECOVERY_SOURCE_ONLY");
  assert.equal(result.automaticRetryPerformed, false);

  manager.close();
});

test("preserves uncertain status when evidence is inconsistent", async () => {
  const { manager, historyStore } = createManager({
    inspectStorage: async () => createEvidence({
      destinationChecksum: "wrong-checksum"
    })
  });

  const result = await manager.reconcileMigration(
    "plan-1",
    "user-1"
  );

  const saved = historyStore.getRecord("plan-1");

  assert.equal(result.outcome, "INCONSISTENT");

  assert.equal(
    saved.status,
    "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
  );

  assert.equal(
    saved.errorCode,
    "RECOVERY_OUTCOME_UNCERTAIN"
  );

  manager.close();
});

test("preserves uncertain status when evidence is incomplete", async () => {
  const { manager, historyStore } = createManager({
    inspectStorage: async () => createEvidence({
      sourceChecksum: null,
      destinationChecksum: null
    })
  });

  const result = await manager.reconcileMigration(
    "plan-1",
    "user-1"
  );

  assert.equal(result.outcome, "UNKNOWN");

  assert.equal(
    historyStore.getRecord("plan-1").status,
    "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
  );

  manager.close();
});

test("rejects malformed storage evidence", async () => {
  const { manager } = createManager({
    inspectStorage: async () => ({
      sourceExists: "yes",
      destinationExists: true,
      sourcePreserved: true,
      routingChanged: false
    })
  });

  await assert.rejects(
    manager.inspectMigration("plan-1", "user-1"),
    error => error.code === "INVALID_STORAGE_EVIDENCE"
  );

  manager.close();
});

test("handles storage inspection failures safely", async () => {
  const { manager, historyStore } = createManager({
    inspectStorage: async () => {
      throw new Error("Storage unavailable.");
    }
  });

  await assert.rejects(
    manager.reconcileMigration("plan-1", "user-1"),
    error => error.code === "STORAGE_INSPECTION_FAILED"
  );

  assert.equal(
    historyStore.getRecord("plan-1").status,
    "RUNNING"
  );

  manager.close();
});

test("does not allow recovery for another user's history", async () => {
  let authorizationCalls = 0;

  const { manager } = createManager({
    authorizeRecovery: async () => {
      authorizationCalls++;
      return true;
    }
  });

  await assert.rejects(
    manager.reconcileMigration("plan-1", "another-user"),
    error => error.code === "HISTORY_NOT_FOUND"
  );

  assert.equal(authorizationCalls, 0);

  manager.close();
});

test("lists only recoverable migrations for the owner and project", () => {
  const historyStore = createHistoryStore();

  historyStore.add(createHistory({
    planId: "plan-2",
    status: "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
  }));

  historyStore.add(createHistory({
    planId: "plan-3",
    status: "COPIED_AND_VERIFIED"
  }));

  historyStore.add(createHistory({
    planId: "plan-4",
    userId: "another-user"
  }));

  const { manager } = createManager({
    historyStore
  });

  const records = manager.listRecoverableMigrations(
    "user-1",
    "project-1"
  );

  assert.equal(records.length, 2);

  assert.ok(
    records.every(record =>
      record.status === "RUNNING" ||
      record.status ===
        "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
    )
  );

  manager.close();
});

test("reports recovery manager safety status", () => {
  const { manager } = createManager();

  const status = manager.getStatus();

  assert.equal(status.recoveryEnabled, true);
  assert.equal(status.explicitAuthorizationRequired, true);
  assert.equal(status.automaticRetryEnabled, false);
  assert.equal(status.automaticDeletionEnabled, false);
  assert.equal(status.automaticRoutingChangeEnabled, false);
  assert.equal(status.activeRecoveryCount, 0);

  manager.close();
});

test("closes safely and rejects later operations", () => {
  const { manager } = createManager();

  assert.equal(manager.close().success, true);
  assert.equal(manager.close().alreadyClosed, true);

  assert.throws(
    () => manager.getStatus(),
    error => error.code === "MANAGER_CLOSED"
  );
});

test("does not close while a recovery inspection is active", async () => {
  let finishInspection;

  const inspectionPromise = new Promise(resolve => {
    finishInspection = resolve;
  });

  const { manager } = createManager({
    inspectStorage: async () => inspectionPromise
  });

  const recovery = manager.reconcileMigration(
    "plan-1",
    "user-1"
  );

  await new Promise(resolve => setImmediate(resolve));

  assert.throws(
    () => manager.close(),
    error => error.code === "ACTIVE_RECOVERIES"
  );

  finishInspection(createEvidence());

  const result = await recovery;

  assert.equal(result.success, true);
  assert.equal(manager.close().success, true);
});

console.log(
  "BALABASE DATABASE SHARD MIGRATION RECOVERY TESTS LOADED"
);
