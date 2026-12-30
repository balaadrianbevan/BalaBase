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
