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
    rawFileStorage,
    fileStorageQuota,
    databaseBackupRuntime,
    databaseBackupStatus,
    databaseBackupHealth,
    persistentStorageAssessment,
    realtimeBroker,
    realtimeEventStore,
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
  const realtimeBrokerStats = safeSnapshot(realtimeBroker, "getStats");
  const realtimeStoreStats = safeSnapshot(realtimeEventStore, "getStats");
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
      providerId: databaseRuntime?.providerId || "unknown"
    },
    fileStorage: {
      metadataAndContent: providerName(rawFileStorage),
      contentStore: rawFileStorage?.contentStore?.providerName || (rawFileStorage?.contentStore ? providerName(rawFileStorage.contentStore) : "local-filesystem"),
      contentStorageMode: rawFileStorage?.contentStore ? "remote-object-storage" : "local-filesystem",
      quotaStore: providerName(fileStorageQuota)
    },
    recovery: {
      backupEnabled: databaseBackupRuntime?.policy?.enabled === true,
      backupConnected: databaseBackupStatus?.connected === true,
      backupHealth: databaseBackupHealth?.status || "unknown",
      persistentStorageConfigured: persistentStorageAssessment?.configured === true,
      persistentStorageRequired: persistentStorageAssessment?.required === true
    },
    hosting: {
      provider: hostingProvider,
      deploymentCommitSha
    },
    realtime: {
      broker: providerName(realtimeBroker),
      eventStore: providerName(realtimeEventStore),
      transport: "server-sent-events",
      multiInstance: false,
      durableReplayEnabled: realtimeBrokerStats.durableReplayEnabled === true,
      publishedEvents: safeCount(realtimeBrokerStats.publishedEvents),
      deliveredEvents: safeCount(realtimeBrokerStats.deliveredEvents),
      failedDeliveries: safeCount(realtimeBrokerStats.failedDeliveries),
      activeSubscribers: safeCount(realtimeBrokerStats.subscribers),
      retainedEvents: safeCount(realtimeStoreStats.retainedEvents),
      retentionLimit: safeCount(realtimeStoreStats.retentionLimit)
    },
    ai: {
      providerCount: aiProviders.length,
      enabledProviderCount: aiProviders.filter(provider => provider?.enabled === true).length
    },
    observability: {
      metricsAvailable: Array.isArray(metrics.series),
      seriesCount: Array.isArray(metrics.series) ? metrics.series.length : 0,
      droppedSeries: Number.isSafeInteger(metrics.droppedSeries) ? metrics.droppedSeries : null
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
