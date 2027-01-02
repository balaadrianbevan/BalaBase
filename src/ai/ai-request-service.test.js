import test from "node:test";
import assert from "node:assert/strict";
import { BalaBaseAiRequestService } from "./ai-request-service.js";

function fixture({ allowed = true, generate = async () => ({ text: "response", model: "test-model" }), authorize = async () => ({ authorized: true, userId: "user-1", role: "owner" }), apiKeys = null, projectStore = null } = {}) {
  const consumed = [];
  const service = new BalaBaseAiRequestService({
    registry: { get(name) { if (name !== "local") throw new Error("disabled"); return { generate }; } },
    projectAuthorization: { requireAccess: authorize, projectStore },
    apiKeys,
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

test("preserves multi-turn message roles and accounts for the complete conversation", async () => {
  let received;
  const pending = fixture({ generate: async input => { received = input; return { text: "context-aware answer" }; } });
  const messages = [
    { role: "system", content: "Be brief" },
    { role: "user", content: "ACID?" },
    { role: "assistant", content: "Atomic." },
    { role: "user", content: "Why?" }
  ];
  const result = await pending.service.generate({
    securityContext: {}, projectId: "p1", provider: "local", messages
  });
  assert.deepEqual(received.messages, messages);
  assert.equal(received.prompt, "Why?");
  assert.equal(pending.consumed[0].inputChars, messages.reduce((n, item) => n + item.content.length, 0));
  assert.equal(result.usage.inputChars, pending.consumed[0].inputChars);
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

test("enforces provider timeout even when the provider never settles", async () => {
  const pending = fixture({ generate: () => new Promise(() => {}) });
  await assert.rejects(
    pending.service.generate({ projectId: "p1", provider: "local", prompt: "hello" }),
    { code: "AI_PROVIDER_TIMEOUT", status: 504 }
  );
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

test("does not consume quota when cancellation occurs during authorization", async () => {
  const client = new AbortController();
  const pending = fixture({
    authorize: async () => {
      client.abort();
      return { authorized: true, userId: "user-1" };
    }
  });
  await assert.rejects(
    pending.service.generate({
      projectId: "p1", provider: "local", prompt: "hello", signal: client.signal
    }),
    { code: "AI_REQUEST_CANCELLED", status: 499 }
  );
  assert.equal(pending.consumed.length, 0);
});

test("rejects invalid cancellation signals", async () => {
  const pending = fixture();
  await assert.rejects(pending.service.generate({ projectId: "p1", provider: "local", prompt: "hello", signal: {} }), { code: "INVALID_AI_SIGNAL" });
});


test("accepts project-scoped AI API keys and attributes quota to the verified project owner", async () => {
  const usageEvents = [];
  const apiKeys = {
    verify(token, options) {
      assert.equal(options.projectId, "p1");
      assert.equal(options.requiredScope, "ai:use");
      return token === "valid-key" ? { keyId: "key-1", projectId: "p1" } : null;
    },
    recordUsage(event) { usageEvents.push(event); }
  };
  const projectStore = { async getProject(projectId) {
    assert.equal(projectId, "p1");
    return { id: projectId, owner_user_id: "owner-7" };
  }};
  const pending = fixture({ apiKeys, projectStore });
  const result = await pending.service.generate({
    apiKeyToken: "valid-key", projectId: "p1", provider: "local", prompt: "hello"
  });
  assert.equal(result.text, "response");
  assert.equal(pending.consumed[0].userId, "owner-7");
  assert.equal(usageEvents.length, 1);
  assert.equal(usageEvents[0].keyId, "key-1");
  assert.equal(usageEvents[0].method, "POST");
  assert.equal(usageEvents[0].route, "/api/ai/projects/p1/generate");
  await assert.rejects(
    pending.service.generate({ apiKeyToken: "wrong-key", projectId: "p1", provider: "local", prompt: "hello" }),
    { code: "INVALID_API_KEY", status: 401 }
  );
});

test("fails closed when API-key project ownership cannot be resolved", async () => {
  const apiKeys = { verify: () => ({ keyId: "key-1", projectId: "p1" }) };
  const pending = fixture({ apiKeys, projectStore: { async getProject() { return null; } } });
  await assert.rejects(
    pending.service.generate({ apiKeyToken: "valid-key", projectId: "p1", provider: "local", prompt: "hello" }),
    { code: "PROJECT_NOT_FOUND", status: 404 }
  );
  assert.equal(pending.consumed.length, 0);
});

test("attaches a correlation ID and upstream status to provider failures without exposing provider messages", async () => {
  const pending = fixture({
    generate: async () => {
      const error = new Error("sensitive upstream response");
      error.code = "AI_PROVIDER_HTTP_ERROR";
      error.status = 503;
      error.upstreamStatus = 401;
      throw error;
    }
  });
  await assert.rejects(
    pending.service.generate({ projectId: "p1", provider: "local", prompt: "hello" }),
    error => error.code === "AI_PROVIDER_HTTP_ERROR" &&
      error.status === 503 && error.upstreamStatus === 401 &&
      typeof error.requestId === "string" && !error.message.includes("sensitive")
  );
});


test("supports account-scoped personal AI quotas without project authorization or provider project context", async () => {
  const consumed = [];
  const recorded = [];
  let authorizationCalls = 0;
  let providerInput;
  const service = new BalaBaseAiRequestService({
    registry: { get() { return { async generate(input) { providerInput = input; return { text: "Personal answer" }; } }; } },
    projectAuthorization: { async requireAccess() { authorizationCalls += 1; throw new Error("project access must not be checked"); } },
    usageStore: {
      async consume(input) { consumed.push({ scope: "project", ...input }); return { allowed: true }; },
      async recordOutput(input) { recorded.push({ scope: "project", ...input }); return true; },
      async consumeAccount(input) { consumed.push({ scope: "account", ...input }); return { allowed: true }; },
      async recordAccountOutput(input) { recorded.push({ scope: "account", ...input }); return true; }
    }
  });
  const result = await service.generate({
    securityContext: Object.freeze({ userId: "account_123" }),
    accountId: "account_123",
    provider: "local",
    prompt: "Hello"
  });
  assert.equal(result.text, "Personal answer");
  assert.equal(authorizationCalls, 0);
  assert.equal(consumed[0].scope, "account");
  assert.equal(consumed[0].accountId, "account_123");
  assert.equal(Object.hasOwn(consumed[0], "projectId"), false);
  assert.equal(consumed[0].userId, "account_123");
  assert.equal(providerInput.projectId, null);
  assert.equal(recorded[0].scope, "account");
  assert.equal(recorded[0].accountId, "account_123");
  assert.equal(Object.hasOwn(recorded[0], "projectId"), false);
});

test("rejects mixed personal-account and project/API-key scopes", async () => {
  const { service, consumed } = fixture();
  await assert.rejects(service.generate({
    accountId: "account_123", projectId: "p1", provider: "local", prompt: "hello"
  }), { code: "INVALID_ACCOUNT_SCOPE" });
  assert.equal(consumed.length, 0);
});


test("forwards incremental provider chunks while retaining quota and output accounting", async () => {
  const chunks = [];
  const records = [];
  const service = new BalaBaseAiRequestService({
    registry: { get() { return {
      async generate() { throw new Error("buffered generation should not run"); },
      async *stream() { yield "first "; yield "second"; }
    }; } },
    projectAuthorization: { async requireAccess() { return { authorized: true, userId: "user-1" }; } },
    usageStore: {
      async consume() { return { allowed: true }; },
      async recordOutput(input) { records.push(input); return true; }
    }
  });
  const result = await service.generate({
    securityContext: {}, projectId: "project-1", provider: "local", prompt: "hello",
    onChunk: chunk => chunks.push(chunk)
  });
  assert.deepEqual(chunks, ["first ", "second"]);
  assert.equal(result.text, "first second");
  assert.equal(result.usage.outputChars, 12);
  assert.equal(records[0].outputChars, 12);
});
