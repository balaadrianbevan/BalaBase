/*
 * BALABASE CROSS-PHASE PLATFORM READINESS
 * Converts already-observed subsystem state into bounded readiness checks.
 * Health checks do not perform duplicate provider I/O.
 * FOR THE GLORY OF YAHUAH
 */

function requireFunction(value, name) {
  if (!value || typeof value !== "object" || typeof value[name] !== "function") {
    throw new TypeError(`Platform readiness requires ${name}().`);
  }
}

export function registerPlatformReadinessChecks(registry, services = {}) {
  if (!registry || typeof registry.register !== "function") {
    throw new TypeError("A service health registry is required.");
  }

  const {
    authenticationStatus,
    databaseStatus,
    fileStatus,
    realtimeBroker,
    aiQuotaStore,
    functionJobQueue,
    fileStorageQuota,
    migrationAuditConnected,
    persistentStorageAssessment,
    aiProviderRegistry,
    requestMetrics,
    databaseBackupRuntime,
    databaseBackupStatus,
    databaseBackupHealth,
    migrationServices = null,
    migrationConnected = true,
    auditAnchorStatus = null
  } = services;

  requireFunction(realtimeBroker, "getStats");
  requireFunction(aiQuotaStore, "checkConnection");
  requireFunction(functionJobQueue, "checkConnection");
  requireFunction(fileStorageQuota, "checkConnection");
  requireFunction(aiProviderRegistry, "list");
  requireFunction(requestMetrics, "snapshot");

  registry.register("authentication", () => authenticationStatus?.success === true);
  registry.register("project-api", () => authenticationStatus?.projects?.success === true);
  registry.register("database", () => databaseStatus?.connected === true);
  registry.register("file-storage", () => fileStatus?.connected === true);
  registry.register("realtime", () => realtimeBroker.getStats().closed === false);
  registry.register("ai-usage", () => aiQuotaStore.checkConnection() === true);
  registry.register("function-job-queue", () => functionJobQueue.checkConnection() === true);
  registry.register("file-quotas", () => fileStorageQuota.checkConnection() === true);
  registry.register("migration-audit", () => migrationAuditConnected === true);

  // A missing persistent mount is visible even on free/staging deployments,
  // but only blocks readiness when the operator explicitly requires one.
  registry.register(
    "persistent-storage-policy",
    () => persistentStorageAssessment?.configured === true,
    { critical: persistentStorageAssessment?.required === true }
  );

  // AI is an optional platform capability: absence is reported, not hidden,
  // and does not make core database/authentication traffic unavailable.
  registry.register(
    "ai-provider-configuration",
    () => aiProviderRegistry.list().some(provider => provider?.enabled === true),
    { critical: false }
  );

  // Metrics are optional for serving requests but remain observable in health.
  registry.register(
    "request-metrics",
    () => {
      const snapshot = requestMetrics.snapshot();
      return Boolean(snapshot && Array.isArray(snapshot.series) &&
        Number.isSafeInteger(snapshot.droppedSeries) && snapshot.droppedSeries >= 0);
    },
    { critical: false }
  );

  if (databaseBackupRuntime?.policy?.enabled === true) {
    registry.register("database-backups", () =>
      databaseBackupStatus?.connected === true &&
      databaseBackupHealth?.status === "healthy"
    );
  }

  if (migrationServices !== null) {
    registry.register("database-migrations", () => migrationConnected === true);
  }

  if (auditAnchorStatus !== null) {
    registry.register("security-audit-anchor", () => auditAnchorStatus?.healthy === true);
  }

  return registry;
}
