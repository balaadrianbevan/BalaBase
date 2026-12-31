import test from "node:test";
import assert from "node:assert/strict";
import { BalaBaseAiRequestService } from "./ai-request-service.js";

function fixture({ allowed = true, generate = async () => ({ text: "response", model: "test-model" }), authorize = async () => ({ authorized: true, userId: "user-1", role: "owner" }) } = {}) {
  const consumed = [];
  const service = new BalaBaseAiRequestService({
    registry: { get(name) { if (name !== "local") throw new Error("disabled"); return { generate }; } },
    projectAuthorization: { requireAccess: authorize },
    usageStore: { async consume(input) { consumed.push(input); return { allowed }; } },
    limits: { maxRequestsPerDay: 2, timeoutMs: 100, maxInputChars: 30, maxOutputChars: 30 }
  });
  return { service, consumed };
}

test("authorizes and accounts project AI generation before provider execution", async () => {
  const { service, consumed } = fixture();
  const result = await service.generate({ securityContext: {}, projectId: "p1", provider: "local", prompt: "Explain databases" });
  assert.equal(result.text, "response");
  assert.equal(result.provider, "local");
  assert.equal(consumed.length, 1);
  assert.equal(consumed[0].projectId, "p1");
  assert.equal(consumed[0].maxRequestsPerDay, 2);
});

test("records generated output usage after successful provider completion", async () => {
  const records = [];
  const service = new BalaBaseAiRequestService({
    registry: { get() { return { generate: async () => ({ text: "measured output" }) }; } },
    projectAuthorization: { requireAccess: async () => ({ authorized: true, userId: "user-1" }) },
    usageStore: {
      async consume() { return { allowed: true }; },
      async recordOutput(input) { records.push(input); return true; }
    }
  });
  const result = await service.generate({
    securityContext: {}, projectId: "project-1", provider: "local", prompt: "hello"
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].requestId, result.requestId);
  assert.equal(records[0].outputChars, result.text.length);
});

test("rejects invalid input before quota consumption", async () => {
  const { service, consumed } = fixture();
  await assert.rejects(service.generate({ projectId: "p1", provider: "local", prompt: " " }), { code: "INVALID_PROMPT" });
  await assert.rejects(service.generate({ projectId: "p1", provider: "local", prompt: "x".repeat(31) }), { code: "INVALID_PROMPT" });
  assert.equal(consumed.length, 0);
});

test("fails closed when authorization or quota verification fails", async () => {
  const denied = fixture({ authorize: async () => { throw new Error("denied"); } });
  await assert.rejects(denied.service.generate({ securityContext: {}, projectId: "p1", provider: "local", prompt: "hello" }), { code: "AI_ACCESS_DENIED" });
  const quota = fixture({ allowed: false });
  await assert.rejects(quota.service.generate({ securityContext: {}, projectId: "p1", provider: "local", prompt: "hello" }), { code: "AI_QUOTA_EXCEEDED" });
});

test("rejects disabled providers and oversized model output", async () => {
  const disabled = fixture();
  await assert.rejects(disabled.service.generate({ projectId: "p1", provider: "missing", prompt: "hello" }), { code: "AI_PROVIDER_UNAVAILABLE" });
  const oversized = fixture({ generate: async () => ({ text: "x".repeat(31) }) });
  await assert.rejects(oversized.service.generate({ projectId: "p1", provider: "local", prompt: "hello" }), { code: "AI_OUTPUT_TOO_LARGE" });
});

test("times out slow providers and aborts their signal", async () => {
  let signal;
  const slow = fixture({ generate: ({ signal: received }) => {
    signal = received;
    return new Promise(resolve => setTimeout(() => resolve({ text: "late" }), 200));
  } });
  await assert.rejects(slow.service.generate({ projectId: "p1", provider: "local", prompt: "hello" }), { code: "AI_PROVIDER_TIMEOUT" });
  assert.equal(signal.aborted, true);
});

test("propagates client cancellation to the provider and returns a cancellation error", async () => {
  let providerSignal;
  const pending = fixture({ generate: ({ signal }) => {
    providerSignal = signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  } });
  const client = new AbortController();
  const generation = pending.service.generate({ projectId: "p1", provider: "local", prompt: "hello", signal: client.signal });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(providerSignal.aborted, false);
  client.abort();
  await assert.rejects(generation, { code: "AI_REQUEST_CANCELLED", status: 499 });
  assert.equal(providerSignal.aborted, true);
});

test("returns promptly when a provider ignores the propagated abort signal", async () => {
  let providerSignal;
  const pending = fixture({ generate: ({ signal }) => {
    providerSignal = signal;
    return new Promise(() => {});
  } });
  const client = new AbortController();
  const generation = pending.service.generate({
    projectId: "p1", provider: "local", prompt: "hello", signal: client.signal
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(providerSignal.aborted, false);
  client.abort();
  await assert.rejects(generation, { code: "AI_REQUEST_CANCELLED", status: 499 });
  assert.equal(providerSignal.aborted, true);
});

test("rejects an already-aborted request before consuming quota", async () => {
  const pending = fixture();
  const client = new AbortController();
  client.abort();
  await assert.rejects(pending.service.generate({ projectId: "p1", provider: "local", prompt: "hello", signal: client.signal }), { code: "AI_REQUEST_CANCELLED", status: 499 });
  assert.equal(pending.consumed.length, 0);
});

test("rejects invalid cancellation signals", async () => {
  const pending = fixture();
  await assert.rejects(pending.service.generate({ projectId: "p1", provider: "local", prompt: "hello", signal: {} }), { code: "INVALID_AI_SIGNAL" });
});
