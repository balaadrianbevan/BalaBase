/*
 * BALABASE BUILT-IN PLATFORM FUNCTION HANDLERS
 * Read-only, bounded tasks for health, storage accounting and AI provider readiness.
 * No uploaded code, eval, dynamic imports or arbitrary shell commands are executed.
 * FOR THE GLORY OF YAHUAH
 */

function requiredService(value, method, label) {
  if (!value || typeof value[method] !== "function") {
    throw new TypeError(`${label} must implement ${method}().`);
  }
  return value;
}

async function inspect(name, operation) {
  try {
    const result = await operation();
    const healthy = result === true ||
      result?.healthy === true ||
      result?.connected === true ||
      result?.success === true;
    return Object.freeze({ name, healthy, status: healthy ? "healthy" : "unhealthy" });
  } catch {
    return Object.freeze({ name, healthy: false, status: "error" });
  }
}

export function createPlatformFunctionHandlers({
  database, fileStorage, quotaStore, projectStore,
  realtimeEventStore, aiQuotaStore, aiProviderRegistry, functionJobQueue
} = {}) {
  requiredService(database, "checkConnection", "Database");
  requiredService(fileStorage, "checkConnection", "File storage");
  requiredService(quotaStore, "checkConnection", "Storage quota");
  requiredService(projectStore, "getProject", "Project store");
  requiredService(realtimeEventStore, "getStats", "Realtime event store");
  requiredService(aiQuotaStore, "checkConnection", "AI usage store");
  requiredService(aiProviderRegistry, "list", "AI provider registry");
  requiredService(functionJobQueue, "checkConnection", "Function job queue");
  requiredService(quotaStore, "getUsage", "Storage quota");

  return Object.freeze({
    "platform.health-check": async () => {
      const checks = await Promise.all([
        inspect("database", () => database.checkConnection()),
        inspect("file-storage", () => fileStorage.checkConnection()),
        inspect("storage-quota", () => quotaStore.checkConnection()),
        inspect("realtime-event-history", () => realtimeEventStore.getStats() && true),
        inspect("ai-usage-ledger", () => aiQuotaStore.checkConnection()),
        inspect("function-job-queue", () => functionJobQueue.checkConnection())
      ]);
      const providers = aiProviderRegistry.list();
      return Object.freeze({
        status: checks.every(check => check.healthy) ? "healthy" : "degraded",
        checkedAt: new Date().toISOString(),
        checks,
        ai: Object.freeze({
          registeredProviders: providers.length,
          enabledProviders: providers.filter(provider => provider.enabled).length
        })
      });
    },
    "platform.project-storage-report": async job => {
      const project = await projectStore.getProject(job.projectId);
      if (!project || typeof project.owner_user_id !== "string" || !project.owner_user_id) {
        const error = new Error("Project storage usage is unavailable.");
        error.code = "PROJECT_NOT_FOUND";
        throw error;
      }
      const usage = await quotaStore.getUsage(project.owner_user_id, job.projectId);
      return Object.freeze({
        projectId: job.projectId,
        usedBytes: usage.usedBytes,
        usedFiles: usage.usedFiles,
        reservedBytes: usage.reservedBytes,
        reservedFiles: usage.reservedFiles,
        maxBytes: usage.maxBytes,
        maxFiles: usage.maxFiles,
        availableBytes: usage.availableBytes,
        availableFiles: usage.availableFiles,
        updatedAt: usage.updatedAt ?? null
      });
    },
    "platform.ai-provider-status": async () => {
      const providers = aiProviderRegistry.list().map(provider => Object.freeze({
        name: provider.name,
        enabled: provider.enabled
      }));
      return Object.freeze({
        registeredProviders: providers.length,
        enabledProviders: providers.filter(provider => provider.enabled).length,
        providers
      });
    }
  });
}
