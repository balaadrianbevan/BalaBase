/*
 * BALABASE RUNTIME PROVIDER INVENTORY
 * Sanitized, read-only provider and capability diagnostics for health reporting.
 */

function providerName(instance) {
  return instance?.constructor?.name || "unavailable";
}
function safeSnapshot(instance, method) {
  try {
    const value = instance?.[method]?.();
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function buildRuntimeProviderInventory(services = {}) {
  const {
    authenticationSystem,
    authenticationRateLimitRuntime,
    databaseRuntime,
    databaseStatus,
    fileStorageStatus,
    fileQuotaStatus,
    rawFileStorage,
    fileStorageQuota,
    databaseBackupRuntime,
    databaseBackupStatus,
    databaseBackupHealth,
    persistentStorageAssessment,
    realtimeBroker,
    realtimeEventStore,
    sharedRealtimeEventStore,
    aiProviderRegistry,
    functionJobQueue,
    functionJobWorker,
    requestMetrics,
    securityAuditAnchorStore,
    deploymentCommitSha = null,
    hostingProvider = "unknown"
  } = services;

  const aiProviders = aiProviderRegistry?.list?.() || [];
  const metrics = requestMetrics?.snapshot?.() || {};
  const transactionStats = safeSnapshot(databaseRuntime?.database, "getWriteTransactionStats");
  const backupRuntimeStatus = safeSnapshot(databaseBackupRuntime, "getStatus");
  const realtimeBrokerStats = safeSnapshot(realtimeBroker, "getStats");
  const realtimeStore = sharedRealtimeEventStore || realtimeEventStore;
  const realtimeStoreStats = safeSnapshot(realtimeStore, "getStats");
  const workerStatus = safeSnapshot(functionJobWorker, "getStatus");
  const userStore = authenticationSystem?.userStore;
  const sessionStore = authenticationSystem?.sessionStore;

  return {
    authentication: {
      users: providerName(userStore),
      sessions: providerName(sessionStore),
      postgresBacked: providerName(userStore) === "PostgreSQLUserStore" &&
        providerName(sessionStore) === "PostgreSQLSessionStore",
      rateLimitStore: authenticationRateLimitRuntime?.provider || "unavailable",
      sharedRateLimits: authenticationRateLimitRuntime?.provider === "postgresql"
    },
    projects: {
      store: providerName(authenticationSystem?.projectStore),
      apiKeys: providerName(authenticationSystem?.apiKeyStore)
    },
    database: {
      providerType: databaseRuntime?.providerType || "unknown",
      providerId: databaseRuntime?.providerId || "unknown",
      connected: databaseStatus?.connected === true,
      transactions: {
        managerAvailable: transactionStats.available === true,
        pending: safeCount(transactionStats.pending),
        started: safeCount(transactionStats.started),
        committed: safeCount(transactionStats.committed),
        rolledBack: safeCount(transactionStats.rolledBack),
        failed: safeCount(transactionStats.failed),
        busyRetries: safeCount(transactionStats.busyRetries),
        rollbackFailed: safeCount(transactionStats.rollbackFailed)
      }
    },
    fileStorage: {
      metadataAndContent: providerName(rawFileStorage),
      contentStore: rawFileStorage?.contentStore?.providerName || (rawFileStorage?.contentStore ? providerName(rawFileStorage.contentStore) : "local-filesystem"),
      contentStorageMode: rawFileStorage?.contentStore ? "remote-object-storage" : "local-filesystem",
      quotaStore: providerName(fileStorageQuota),
      connected: fileStorageStatus?.connected === true,
      quotaConnected: fileQuotaStatus?.connected === true
    },
    recovery: {
      backupEnabled: databaseBackupRuntime?.policy?.enabled === true,
      backupConnected: databaseBackupStatus?.connected === true,
      backupHealth: databaseBackupHealth?.status || "unknown",
      persistentStorageConfigured: persistentStorageAssessment?.configured === true,
      persistentStorageRequired: persistentStorageAssessment?.required === true,
      backupScope: typeof backupRuntimeStatus.scope === "string" ? backupRuntimeStatus.scope : null,
      scheduledCount: safeCount(backupRuntimeStatus.scheduledCount),
      runningCount: safeCount(backupRuntimeStatus.runningCount),
      lastSuccessAt: typeof backupRuntimeStatus.lastSuccessAt === "string" ? backupRuntimeStatus.lastSuccessAt : null,
      remoteStorageVerified: backupRuntimeStatus.remoteStorageVerified === true,
      fileContentsIncluded: backupRuntimeStatus.fileContentsIncluded === true,
      fileSnapshotCount: safeCount(backupRuntimeStatus.fileSnapshot?.fileCount),
      fileSnapshotBytes: safeCount(backupRuntimeStatus.fileSnapshot?.totalBytes)
    },
    hosting: {
      provider: hostingProvider,
      deploymentCommitSha
    },
    realtime: {
      broker: providerName(realtimeBroker),
      eventStore: providerName(realtimeStore),
      localEventStore: providerName(realtimeEventStore),
      transport: realtimeBrokerStats.multiInstance === true
        ? "postgres-listen-notify+server-sent-events"
        : "server-sent-events",
      multiInstance: realtimeBrokerStats.multiInstance === true,
      durableReplayEnabled: realtimeBrokerStats.durableReplayEnabled === true,
      publishedEvents: safeCount(realtimeBrokerStats.publishedEvents),
      deliveredEvents: safeCount(realtimeBrokerStats.deliveredEvents),
      failedDeliveries: safeCount(realtimeBrokerStats.failedDeliveries),
      activeSubscribers: safeCount(realtimeBrokerStats.subscribers),
      retainedEvents: safeCount(realtimeStoreStats.retainedEvents),
      retentionLimit: safeCount(realtimeStoreStats.retentionLimit),
      listenerReconnectAttempts: safeCount(realtimeStoreStats.reconnectAttempts),
      listenerReconnectScheduled: realtimeStoreStats.reconnectScheduled === true
    },
    ai: {
      providerCount: aiProviders.length,
      enabledProviderCount: aiProviders.filter(provider => provider?.enabled === true).length
    },
    observability: {
      metricsAvailable: Array.isArray(metrics.series),
      seriesCount: Array.isArray(metrics.series) ? metrics.series.length : 0,
      droppedSeries: Number.isSafeInteger(metrics.droppedSeries) ? metrics.droppedSeries : null,
      collectedAt: typeof metrics.collectedAt === "string" ? metrics.collectedAt : null,
      requestsTotal: Array.isArray(metrics.series)
        ? metrics.series.reduce((total, entry) => total + (safeCount(entry?.requests) ?? 0), 0)
        : null,
      clientErrorsTotal: Array.isArray(metrics.series)
        ? metrics.series.reduce((total, entry) => total + (safeCount(entry?.status?.["4xx"]) ?? 0), 0)
        : null,
      serverErrorsTotal: Array.isArray(metrics.series)
        ? metrics.series.reduce((total, entry) => total + (safeCount(entry?.errors) ?? 0), 0)
        : null,
      averageDurationMs: Array.isArray(metrics.series)
        ? (() => {
            const count = metrics.series.reduce((total, entry) => total + (safeCount(entry?.requests) ?? 0), 0);
            const duration = metrics.series.reduce((total, entry) =>
              total + (Number.isFinite(entry?.totalDurationMs) && entry.totalDurationMs >= 0 ? entry.totalDurationMs : 0), 0);
            return count ? Math.round((duration / count) * 100) / 100 : 0;
          })()
        : null,
      maxDurationMs: Array.isArray(metrics.series)
        ? metrics.series.reduce((maximum, entry) =>
            Math.max(maximum, Number.isFinite(entry?.maxDurationMs) && entry.maxDurationMs >= 0 ? entry.maxDurationMs : 0), 0)
        : null
    },
    security: {
      projectAuthorization: Boolean(authenticationSystem?.projectAuthorization),
      auditStore: providerName(authenticationSystem?.securityAudit),
      externalAuditAnchorEnabled: Boolean(securityAuditAnchorStore)
    },
    compute: {
      jobQueue: providerName(functionJobQueue),
      worker: {
        running: workerStatus.running === true,
        registeredFunctions: Array.isArray(workerStatus.registeredFunctions)
          ? workerStatus.registeredFunctions.filter(name =>
              typeof name === "string" && /^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(name)
            ).slice(0, 100)
          : [],
        claimed: safeCount(workerStatus.claimed),
        succeeded: safeCount(workerStatus.succeeded),
        retried: safeCount(workerStatus.retried),
        failed: safeCount(workerStatus.failed)
      },
      executesUserCode: false
    }
  };
}
