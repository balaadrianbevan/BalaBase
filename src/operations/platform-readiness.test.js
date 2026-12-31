import test from "node:test";
import assert from "node:assert/strict";
import { ServiceHealthRegistry } from "./service-health-registry.js";
import { registerPlatformReadinessChecks } from "./platform-readiness.js";

function createServices(overrides = {}) {
  return {
    authenticationStatus: { success: true, projects: { success: true } },
    databaseStatus: { connected: true },
    fileStatus: { connected: true },
    realtimeBroker: { getStats: () => ({ closed: false }) },
    aiQuotaStore: { checkConnection: () => true },
    functionJobQueue: { checkConnection: () => true },
    fileStorageQuota: { checkConnection: () => true },
    migrationAuditConnected: true,
    persistentStorageAssessment: { required: false, configured: false },
    aiProviderRegistry: { list: () => [] },
    requestMetrics: { snapshot: () => ({ series: [], droppedSeries: 0 }) },
    databaseBackupRuntime: { policy: { enabled: true } },
    databaseBackupStatus: { connected: true },
    databaseBackupHealth: { status: "healthy" },
    migrationServices: null,
    migrationConnected: true,
    auditAnchorStatus: null,
    ...overrides
  };
}

test("registers readiness checks across core and optional platform services", async () => {
  const registry = new ServiceHealthRegistry();
  registerPlatformReadinessChecks(registry, createServices());
  const result = await registry.inspect();
  const statuses = Object.fromEntries(result.services.map(item => [item.name, item]));

  assert.equal(result.healthy, true);
  for (const name of [
    "authentication", "project-api", "database", "file-storage", "realtime",
    "ai-usage", "function-job-queue", "file-quotas", "migration-audit",
    "persistent-storage-policy", "ai-provider-configuration", "request-metrics",
    "database-backups"
  ]) assert.ok(statuses[name], `missing readiness service: ${name}`);

  assert.equal(statuses["persistent-storage-policy"].healthy, false);
  assert.equal(statuses["persistent-storage-policy"].critical, false);
  assert.equal(statuses["ai-provider-configuration"].healthy, false);
  assert.equal(statuses["ai-provider-configuration"].critical, false);
  assert.equal(statuses["request-metrics"].healthy, true);
});

test("required persistent storage blocks readiness when its path policy is not configured", async () => {
  const registry = new ServiceHealthRegistry();
  registerPlatformReadinessChecks(registry, createServices({
    persistentStorageAssessment: { required: true, configured: false }
  }));
  const result = await registry.inspect();
  const storage = result.services.find(item => item.name === "persistent-storage-policy");
  assert.equal(storage.critical, true);
  assert.equal(storage.healthy, false);
  assert.equal(result.status, "degraded");
});

test("reports optional AI provider availability without taking core APIs offline", async () => {
  const registry = new ServiceHealthRegistry();
  registerPlatformReadinessChecks(registry, createServices({
    aiProviderRegistry: { list: () => [{ name: "compatible", enabled: true }] }
  }));
  const result = await registry.inspect();
  const ai = result.services.find(item => item.name === "ai-provider-configuration");
  assert.equal(ai.healthy, true);
  assert.equal(result.healthy, true);
});

test("critical project API, backup and realtime failures degrade readiness", async () => {
  const registry = new ServiceHealthRegistry();
  registerPlatformReadinessChecks(registry, createServices({
    authenticationStatus: { success: true, projects: { success: false } },
    databaseBackupHealth: { status: "degraded" },
    realtimeBroker: { getStats: () => ({ closed: true }) }
  }));
  const result = await registry.inspect();
  assert.equal(result.healthy, false);
  for (const name of ["project-api", "realtime", "database-backups"]) {
    assert.equal(result.services.find(item => item.name === name).healthy, false);
  }
});

test("rejects missing required subsystem contracts", () => {
  assert.throws(
    () => registerPlatformReadinessChecks(new ServiceHealthRegistry(), {}),
    /getStats/
  );
});
