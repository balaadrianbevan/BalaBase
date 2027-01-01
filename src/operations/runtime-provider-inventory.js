/*
 * BALABASE RUNTIME PROVIDER INVENTORY
 * Sanitized, read-only provider and capability diagnostics for health reporting.
 */

function providerName(instance) {
  return instance?.constructor?.name || "unavailable";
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
      multiInstance: false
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
      worker: typeof functionJobWorker?.getStatus === "function"
        ? functionJobWorker.getStatus()
        : { running: false, registeredFunctions: [] },
      executesUserCode: false
    }
  };
}
