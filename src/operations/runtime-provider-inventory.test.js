import test from "node:test";
import assert from "node:assert/strict";
import { buildRuntimeProviderInventory } from "./runtime-provider-inventory.js";

test("reports selected providers and capability boundaries across platform phases", () => {
  class PostgreSQLUserStore {}
  class PostgreSQLSessionStore {}
  class SQLiteProjectStore {}
  class SQLiteApiKeyStore {}
  class CoreDatabase {}
  class LocalFileStorage {}
  class SQLiteQuotaStore {}
  class RealtimeBroker {}
  class SQLiteRealtimeEventStore {}
  class SQLiteFunctionJobQueue {}
  class SQLiteSecurityAuditStore {}

  const inventory = buildRuntimeProviderInventory({
    authenticationSystem: {
      userStore: new PostgreSQLUserStore(),
      sessionStore: new PostgreSQLSessionStore(),
      projectStore: new SQLiteProjectStore(),
      apiKeyStore: new SQLiteApiKeyStore(),
      projectAuthorization: {},
      securityAudit: new SQLiteSecurityAuditStore()
    },
    authenticationRateLimitRuntime: { provider: "postgresql" },
    databaseRuntime: { providerType: "sqlite", providerId: "sqlite-primary" },
    rawFileStorage: new LocalFileStorage(),
    fileStorageQuota: new SQLiteQuotaStore(),
    databaseBackupRuntime: { policy: { enabled: true } },
    databaseBackupStatus: { connected: true },
    databaseBackupHealth: { status: "healthy" },
    persistentStorageAssessment: { configured: false, required: false },
    realtimeBroker: Object.assign(new RealtimeBroker(), {
      getStats: () => ({
        publishedEvents: 12, deliveredEvents: 11, failedDeliveries: 1,
        subscribers: 3, durableReplayEnabled: true, secret: "never-export"
      })
    }),
    realtimeEventStore: Object.assign(new SQLiteRealtimeEventStore(), {
      getStats: () => ({ retainedEvents: 8, retentionLimit: 1000, secret: "never-export" })
    }),
    aiProviderRegistry: { list: () => [{ enabled: true }, { enabled: false }] },
    functionJobQueue: new SQLiteFunctionJobQueue(),
    functionJobWorker: { getStatus: () => ({
      running: true, registeredFunctions: ["platform.health-check"], claimed: 9,
      succeeded: 8, retried: 1, failed: 0, secret: "never-export"
    }) },
    requestMetrics: { snapshot: () => ({ series: [{ key: "GET /health" }], droppedSeries: 0 }) },
    securityAuditAnchorStore: null,
    deploymentCommitSha: "a".repeat(40),
    hostingProvider: "render"
  });

  assert.equal(inventory.authentication.postgresBacked, true);
  assert.equal(inventory.authentication.rateLimitStore, "postgresql");
  assert.equal(inventory.authentication.sharedRateLimits, true);
  assert.equal(inventory.projects.store, "SQLiteProjectStore");
  assert.equal(inventory.database.providerId, "sqlite-primary");
  assert.equal(inventory.fileStorage.quotaStore, "SQLiteQuotaStore");
  assert.equal(inventory.recovery.backupConnected, true);
  assert.equal(inventory.recovery.persistentStorageConfigured, false);
  assert.equal(inventory.realtime.multiInstance, false);
  assert.equal(inventory.realtime.durableReplayEnabled, true);
  assert.equal(inventory.realtime.publishedEvents, 12);
  assert.equal(inventory.realtime.activeSubscribers, 3);
  assert.equal(inventory.realtime.retainedEvents, 8);
  assert.equal(inventory.compute.worker.claimed, 9);
  assert.equal(inventory.compute.worker.succeeded, 8);
  assert.equal(JSON.stringify({ realtime: inventory.realtime, compute: inventory.compute }).includes("never-export"), false);
  assert.equal(inventory.ai.enabledProviderCount, 1);
  assert.equal(inventory.observability.seriesCount, 1);
  assert.equal(inventory.security.externalAuditAnchorEnabled, false);
  assert.equal(inventory.compute.executesUserCode, false);
  assert.equal(inventory.compute.worker.running, true);
  assert.deepEqual(inventory.compute.worker.registeredFunctions, ["platform.health-check"]);
});

test("fails safely when optional subsystems are unavailable", () => {
  const inventory = buildRuntimeProviderInventory();
  assert.equal(inventory.authentication.users, "unavailable");
  assert.equal(inventory.authentication.postgresBacked, false);
  assert.equal(inventory.authentication.rateLimitStore, "unavailable");
  assert.equal(inventory.authentication.sharedRateLimits, false);
  assert.equal(inventory.ai.enabledProviderCount, 0);
  assert.equal(inventory.observability.metricsAvailable, false);
  assert.equal(inventory.compute.executesUserCode, false);
  assert.equal(inventory.compute.worker.running, false);
});


test("reports remote file content storage separately from local filesystem metadata", () => {
  const inventory = buildRuntimeProviderInventory({
    rawFileStorage: { contentStore: { providerName: "BalaBase Tigris File Content" } }
  });
  assert.equal(inventory.fileStorage.contentStore, "BalaBase Tigris File Content");
  assert.equal(inventory.fileStorage.contentStorageMode, "remote-object-storage");
});

test("reports unavailable realtime and worker metrics safely", () => {
  const inventory = buildRuntimeProviderInventory({
    realtimeBroker: { getStats() { throw new Error("closed"); } },
    realtimeEventStore: { getStats() { throw new Error("closed"); } },
    functionJobWorker: { getStatus() { throw new Error("closed"); } }
  });
  assert.equal(inventory.realtime.publishedEvents, null);
  assert.equal(inventory.realtime.retainedEvents, null);
  assert.equal(inventory.compute.worker.running, false);
  assert.deepEqual(inventory.compute.worker.registeredFunctions, []);
});


test("reports bounded request totals and latency without exposing raw metric labels", () => {
  const inventory = buildRuntimeProviderInventory({
    requestMetrics: {
      snapshot: () => ({
        collectedAt: "2027-01-01T12:00:00.000Z",
        droppedSeries: 2,
        series: [
          { requests: 10, errors: 2, totalDurationMs: 250, maxDurationMs: 90, status: { "4xx": 1 } },
          { requests: 5, errors: 1, totalDurationMs: 250, maxDurationMs: 120, status: { "4xx": 3 } }
        ]
      })
    }
  });
  assert.equal(inventory.observability.requestsTotal, 15);
  assert.equal(inventory.observability.clientErrorsTotal, 4);
  assert.equal(inventory.observability.serverErrorsTotal, 3);
  assert.equal(inventory.observability.averageDurationMs, 33.33);
  assert.equal(inventory.observability.maxDurationMs, 120);
  assert.equal(inventory.observability.collectedAt, "2027-01-01T12:00:00.000Z");
  assert.equal(JSON.stringify(inventory.observability).includes("rawPath"), false);
});

test("keeps aggregate request metrics unavailable when the snapshot is malformed", () => {
  const inventory = buildRuntimeProviderInventory({
    requestMetrics: { snapshot: () => ({ series: null, droppedSeries: 0 }) }
  });
  assert.equal(inventory.observability.requestsTotal, null);
  assert.equal(inventory.observability.averageDurationMs, null);
});


test("reports sanitized database transaction, storage and backup evidence", () => {
  const inventory = buildRuntimeProviderInventory({
    databaseRuntime: {
      providerType: "sqlite",
      providerId: "primary",
      database: { getWriteTransactionStats: () => ({
        available: true, pending: 2, started: 40, committed: 35,
        rolledBack: 3, failed: 2, busyRetries: 7, rollbackFailed: 0,
        unavailableReason: "private-detail", lastFailureTransactionId: "private-id"
      }) }
    },
    databaseStatus: { connected: true },
    fileStorageStatus: { connected: true },
    fileQuotaStatus: { connected: true },
    databaseBackupRuntime: {
      getStatus: () => ({
        scope: "core_database_only", scheduledCount: 4, runningCount: 1,
        lastSuccessAt: "2027-01-01T11:00:00.000Z",
        remoteStorageVerified: true, fileContentsIncluded: true,
        fileSnapshot: { fileCount: 6, totalBytes: 4096, fileNames: ["private.txt"] },
        lastError: "private error details"
      })
    }
  });
  assert.equal(inventory.database.connected, true);
  assert.equal(inventory.database.transactions.pending, 2);
  assert.equal(inventory.database.transactions.committed, 35);
  assert.equal(inventory.database.transactions.rollbackFailed, 0);
  assert.equal(inventory.fileStorage.connected, true);
  assert.equal(inventory.fileStorage.quotaConnected, true);
  assert.equal(inventory.recovery.backupScope, "core_database_only");
  assert.equal(inventory.recovery.scheduledCount, 4);
  assert.equal(inventory.recovery.runningCount, 1);
  assert.equal(inventory.recovery.remoteStorageVerified, true);
  assert.equal(inventory.recovery.fileSnapshotCount, 6);
  assert.equal(inventory.recovery.fileSnapshotBytes, 4096);
  const exposed = JSON.stringify(inventory);
  assert.equal(exposed.includes("private-detail"), false);
  assert.equal(exposed.includes("private-id"), false);
  assert.equal(exposed.includes("private.txt"), false);
  assert.equal(exposed.includes("private error details"), false);
});


test("reports PostgreSQL shared realtime fan-out only when it is configured", () => {
  const inventory = buildRuntimeProviderInventory({
    realtimeBroker: {
      getStats: () => ({
        multiInstance: true, durableReplayEnabled: true,
        publishedEvents: 4, deliveredEvents: 6, failedDeliveries: 0, subscribers: 2
      })
    }
  });
  assert.equal(inventory.realtime.multiInstance, true);
  assert.equal(inventory.realtime.transport, "postgres-listen-notify+server-sent-events");
  const local = buildRuntimeProviderInventory({
    realtimeBroker: { getStats: () => ({ multiInstance: false }) }
  });
  assert.equal(local.realtime.multiInstance, false);
  assert.equal(local.realtime.transport, "server-sent-events");
});

test("reports the authoritative shared realtime store and sanitized listener recovery state", () => {
  class SQLiteRealtimeEventStore {}
  class PostgresRealtimeEventStore {}
  const inventory = buildRuntimeProviderInventory({
    realtimeBroker: { getStats: () => ({
      multiInstance: false, durableReplayEnabled: true,
      publishedEvents: 1, deliveredEvents: 0, failedDeliveries: 0, subscribers: 0
    }) },
    realtimeEventStore: new SQLiteRealtimeEventStore(),
    sharedRealtimeEventStore: Object.assign(new PostgresRealtimeEventStore(), {
      getStats: () => ({
        shared: true, listening: false, retentionLimit: 5000,
        reconnectAttempts: 3, reconnectScheduled: true,
        receivedNotifications: 4, failedNotifications: 1,
        connectionString: "must-not-leak"
      })
    })
  });
  assert.equal(inventory.realtime.eventStore, "PostgresRealtimeEventStore");
  assert.equal(inventory.realtime.localEventStore, "SQLiteRealtimeEventStore");
  assert.equal(inventory.realtime.retentionLimit, 5000);
  assert.equal(inventory.realtime.listenerReconnectAttempts, 3);
  assert.equal(inventory.realtime.listenerReconnectScheduled, true);
  assert.equal(inventory.realtime.multiInstance, false);
  assert.equal(JSON.stringify(inventory.realtime).includes("must-not-leak"), false);
});
