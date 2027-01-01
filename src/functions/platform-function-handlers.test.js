import test from "node:test";
import assert from "node:assert/strict";
import { createPlatformFunctionHandlers } from "./platform-function-handlers.js";

function dependencies() {
  return {
    database: { checkConnection: () => true },
    fileStorage: { checkConnection: () => true },
    quotaStore: {
      checkConnection: () => true,
      getUsage: async (ownerId, projectId) => ({
        ownerId, projectId, usedBytes: 12, usedFiles: 2, reservedBytes: 3,
        reservedFiles: 1, maxBytes: 100, maxFiles: 10,
        availableBytes: 85, availableFiles: 7, updatedAt: "2027-01-01T00:00:00.000Z"
      })
    },
    projectStore: { getProject: async id => ({ id, owner_user_id: "owner-private" }) },
    realtimeEventStore: { getStats: () => ({ retainedEvents: 3 }) },
    aiQuotaStore: { checkConnection: () => true },
    aiProviderRegistry: { list: () => [{ name: "local-provider", enabled: false }, { name: "remote-provider", enabled: true }] },
    functionJobQueue: { checkConnection: () => true }
  };
}

test("platform health task checks real backing services and reports AI provider readiness", async () => {
  const handlers = createPlatformFunctionHandlers(dependencies());
  const result = await handlers["platform.health-check"]();
  assert.equal(result.status, "healthy");
  assert.equal(result.checks.length, 6);
  assert.ok(result.checks.every(check => check.healthy));
  assert.deepEqual(result.ai, { registeredProviders: 2, enabledProviders: 1 });
});

test("project storage task returns actual quota measurements without exposing owner identifiers", async () => {
  const handlers = createPlatformFunctionHandlers(dependencies());
  const result = await handlers["platform.project-storage-report"]({ projectId: "project-1" });
  assert.equal(result.projectId, "project-1");
  assert.equal(result.usedBytes, 12);
  assert.equal(result.availableBytes, 85);
  assert.equal("ownerId" in result, false);
});

test("AI provider task exposes only provider names and enabled state", async () => {
  const handlers = createPlatformFunctionHandlers(dependencies());
  const result = await handlers["platform.ai-provider-status"]();
  assert.equal(result.enabledProviders, 1);
  assert.deepEqual(result.providers, [
    { name: "local-provider", enabled: false },
    { name: "remote-provider", enabled: true }
  ]);
});

test("project storage task rejects deleted or unowned projects", async () => {
  const deps = dependencies();
  deps.projectStore.getProject = async () => null;
  const handlers = createPlatformFunctionHandlers(deps);
  await assert.rejects(() => handlers["platform.project-storage-report"]({ projectId: "missing" }), { code: "PROJECT_NOT_FOUND" });
});
