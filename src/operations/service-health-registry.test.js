import test from "node:test";
import assert from "node:assert/strict";
import { ServiceHealthRegistry } from "./service-health-registry.js";

test("registers and evaluates healthy services", async () => {
  const registry = new ServiceHealthRegistry();
  registry.register("database.primary", async () => ({ connected: true }));
  registry.register("auth.sessions", () => true);
  const result = await registry.inspect();
  assert.equal(result.healthy, true);
  assert.equal(result.status, "ready");
  assert.deepEqual(result.services.map(item => item.status), ["healthy", "healthy"]);
});

test("explicit unhealthy status cannot be overridden by a connected flag", async () => {
  const registry = new ServiceHealthRegistry();
  registry.register("database.primary", () => ({ healthy: false, connected: true, success: true }));
  const result = await registry.inspect();
  assert.equal(result.healthy, false);
  assert.equal(result.services[0].status, "unhealthy");
});

test("critical failures degrade readiness while optional failures do not", async () => {
  const registry = new ServiceHealthRegistry();
  registry.register("database.primary", () => false);
  let result = await registry.inspect();
  assert.equal(result.healthy, false);
  assert.equal(result.status, "degraded");

  const optional = new ServiceHealthRegistry();
  optional.register("ai.provider", () => false, { critical: false });
  result = await optional.inspect();
  assert.equal(result.healthy, true);
  assert.equal(result.services[0].healthy, false);
});

test("contains thrown errors and timeout failures without leaking messages", async () => {
  const registry = new ServiceHealthRegistry({ timeoutMs: 20 });
  let timeoutSignal;
  registry.register("provider.error", () => { throw new Error("secret connection string"); });
  registry.register("provider.slow", signal => {
    timeoutSignal = signal;
    return new Promise(() => {});
  });
  const result = await registry.inspect();
  assert.deepEqual(result.services.map(item => item.status), ["error", "timeout"]);
  assert.equal(timeoutSignal instanceof AbortSignal, true);
  assert.equal(timeoutSignal.aborted, true);
  assert.equal(JSON.stringify(result).includes("secret connection string"), false);
});

test("does not abort successful checks", async () => {
  const registry = new ServiceHealthRegistry({ timeoutMs: 100 });
  let receivedSignal;
  registry.register("provider.fast", signal => {
    receivedSignal = signal;
    return true;
  });
  const result = await registry.inspect();
  assert.equal(result.healthy, true);
  assert.equal(receivedSignal instanceof AbortSignal, true);
  assert.equal(receivedSignal.aborted, false);
});

test("rejects invalid and duplicate registrations", () => {
  const registry = new ServiceHealthRegistry();
  assert.throws(() => registry.register("Bad Name", () => true), /name is invalid/);
  assert.throws(() => registry.register("database", null), /function is required/);
  registry.register("database", () => true);
  assert.throws(() => registry.register("database", () => true), /already registered/);
});

test("unregisters once and validates timeout bounds", () => {
  const registry = new ServiceHealthRegistry();
  const unregister = registry.register("database", () => true);
  assert.equal(registry.size, 1);
  assert.equal(unregister(), true);
  assert.equal(unregister(), false);
  assert.equal(registry.size, 0);
  assert.throws(() => new ServiceHealthRegistry({ timeoutMs: 0 }), /timeout/);
});
