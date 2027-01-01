import test from "node:test";
import assert from "node:assert/strict";
import { AiProviderRegistry } from "./ai-provider-registry.js";

test("providers are disabled by default and enabled explicitly", async () => {
  const registry = new AiProviderRegistry();
  const adapter = { generate: async () => "ok", checkHealth: async () => true };
  registry.register("local-model", adapter);
  assert.throws(() => registry.get("local-model"), error => error.code === "AI_PROVIDER_UNAVAILABLE");
  registry.setEnabled("local-model", true);
  assert.equal(registry.get("local-model"), adapter);
  assert.deepEqual(registry.list(), [{ name: "local-model", enabled: true }]);
});

test("rejects invalid adapters and duplicate providers", () => {
  const registry = new AiProviderRegistry();
  assert.throws(() => registry.register("provider", {}), /adapter contract/);
  const adapter = { generate() {}, checkHealth() {} };
  const unregister = registry.register("provider", adapter);
  assert.throws(() => registry.register("provider", adapter), /already registered/);
  assert.equal(unregister(), true);
  assert.equal(unregister(), false);
  assert.equal(registry.list().length, 0);
});

test("unregisters a provider after it has been enabled or disabled", () => {
  const registry = new AiProviderRegistry();
  const adapter = { generate() {}, checkHealth() {} };
  const unregister = registry.register("toggle-provider", adapter);
  registry.setEnabled("toggle-provider", true);
  registry.setEnabled("toggle-provider", false);
  assert.equal(unregister(), true);
  assert.equal(registry.list().length, 0);
  assert.equal(unregister(), false);
});

test("stale unregister callback cannot remove a later registration of the same adapter", () => {
  const registry = new AiProviderRegistry();
  const adapter = { generate() {}, checkHealth() {} };
  const unregisterOld = registry.register("reused-provider", adapter);
  assert.equal(unregisterOld(), true);
  const unregisterNew = registry.register("reused-provider", adapter, { enabled: true });
  assert.equal(unregisterOld(), false);
  assert.equal(registry.get("reused-provider"), adapter);
  assert.equal(unregisterNew(), true);
  assert.equal(registry.list().length, 0);
});

test("rejects unknown provider registration options", () => {
  const registry = new AiProviderRegistry();
  const adapter = { generate() {}, checkHealth() {} };
  assert.throws(
    () => registry.register("provider", adapter, { enabled: false, endpoint: "https://example.invalid" }),
    error => error.code === "INVALID_PROVIDER_OPTIONS"
  );
});

test("rejects symbol-keyed AI provider registration options", () => {
  const registry = new AiProviderRegistry();
  const adapter = { generate() {}, checkHealth() {} };
  assert.throws(
    () => registry.register("provider", adapter, { enabled: false, [Symbol("hidden")]: true }),
    error => error.code === "INVALID_PROVIDER_OPTIONS"
  );
});
