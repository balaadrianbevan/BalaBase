import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createAiRoutes } from "./ai-routes.js";
import { BalaBaseSecurityContext } from "../security/security-context.js";

function request(url, { method = "POST", body = null, origin = "https://console.example", token = "valid-session-token-123456789", apiKey = null, contentType = "application/json", accept = "application/json" } = {}) {
  const req = new EventEmitter();
  req.url = url; req.method = method;
  req.headers = { origin, cookie: token ? `balabase_session=${encodeURIComponent(token)}` : "", authorization: apiKey ? `Bearer ${apiKey}` : "", "content-type": contentType, accept };
  req[Symbol.asyncIterator] = async function* () { if (body !== null) yield Buffer.from(JSON.stringify(body)); };
  return req;
}
function response() {
  return {
    statusCode: null, headers: {}, body: null, chunks: [], headersSent: false, writableEnded: false,
    writeHead(status, headers) { this.statusCode = status; this.headers = headers; this.headersSent = true; },
    write(value) { this.chunks.push(value); return true; },
    end(value) { this.body = value; this.writableEnded = true; },
    destroy() { this.destroyed = true; }
  };
}
const calls = [];
const handler = createAiRoutes({
  allowedOrigin: "https://console.example",
  securityContextAuthenticator: {
    async authenticateSession(token) {
      if (token !== "valid-session-token-123456789") throw new Error("invalid");
      return Object.freeze({ trusted: true });
    }
  },
  service: {
    async generate(input) {
      calls.push(input);
      return { requestId: "req-1", provider: input.provider, text: "Generated response" };
    }
  }
});

test("generates project AI output using trusted session identity and bounded input contract", async () => {
  const res = response();
  await handler(request("/api/ai/projects/project-1/generate", { body: { provider: "test-provider", prompt: "Explain databases" } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).result.text, "Generated response");
  assert.equal(calls.at(-1).projectId, "project-1");
  assert.equal(calls.at(-1).securityContext.trusted, true);
});

test("accepts structured multi-turn messages and passes roles unchanged to the AI service", async () => {
  const res = response();
  const messages = [
    { role: "system", content: "You are BalaAI." },
    { role: "user", content: "Explain transactions." },
    { role: "assistant", content: "They group database operations." },
    { role: "user", content: "Why are they useful?" }
  ];
  await handler(request("/api/ai/projects/project-1/generate", { body: { provider: "test-provider", messages } }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.at(-1).messages, messages);
});
test("rejects malformed or oversized structured AI conversations", async () => {
  const invalid = response();
  await handler(request("/api/ai/projects/project-1/generate", {
    body: { provider: "test-provider", messages: [{ role: "developer", content: "invalid" }] }
  }), invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(JSON.parse(invalid.body).code, "INVALID_AI_MESSAGES");
  const oversized = response();
  await handler(request("/api/ai/projects/project-1/generate", {
    body: { provider: "test-provider", messages: [{ role: "user", content: "x".repeat(12001) }] }
  }), oversized);
  assert.equal(oversized.statusCode, 413);
});
test("rejects missing sessions and cross-origin requests", async () => {
  const unauthenticated = response();
  await handler(request("/api/ai/projects/project-1/generate", { token: null, body: { provider: "test", prompt: "hello" } }), unauthenticated);
  assert.equal(unauthenticated.statusCode, 401);
  const crossOrigin = response();
  await handler(request("/api/ai/projects/project-1/generate", { origin: "https://attacker.example", body: { provider: "test", prompt: "hello" } }), crossOrigin);
  assert.equal(crossOrigin.statusCode, 403);
});

test("accepts only explicitly configured AI browser origins from the allowlist", async () => {
  const allowlisted = createAiRoutes({
    allowedOrigins: ["https://console.example", "https://balabase-staging.onrender.com"],
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    service: { async generate() { return { text: "Allowed origin response" }; } }
  });
  const accepted = response();
  await allowlisted(request("/api/ai/projects/project-1/generate", {
    origin: "https://balabase-staging.onrender.com",
    body: { provider: "test", prompt: "hello" }
  }), accepted);
  assert.equal(accepted.statusCode, 200);
  const rejected = response();
  await allowlisted(request("/api/ai/projects/project-1/generate", {
    origin: "https://untrusted.example",
    body: { provider: "test", prompt: "hello" }
  }), rejected);
  assert.equal(rejected.statusCode, 403);
  assert.equal(JSON.parse(rejected.body).code, "ORIGIN_NOT_ALLOWED");
});

test("rejects wrong methods, unknown fields and malformed project paths", async () => {
  const wrongMethod = response();
  await handler(request("/api/ai/projects/project-1/generate", { method: "GET" }), wrongMethod);
  assert.equal(wrongMethod.statusCode, 405);
  assert.equal(wrongMethod.headers.Allow, "POST");
  const fields = response();
  await handler(request("/api/ai/projects/project-1/generate", { body: { provider: "test", prompt: "hello", userId: "forged" } }), fields);
  assert.equal(fields.statusCode, 400);
  const path = response();
  await handler(request("/api/ai/projects/%2Fprivate/generate", { body: { provider: "test", prompt: "hello" } }), path);
  assert.equal(path.statusCode, 404);
});

test("maps provider and quota errors without leaking internal messages", async () => {
  const failing = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({}); } },
    service: { async generate() { const error = new Error("secret provider credential detail"); error.status = 503; error.code = "AI_PROVIDER_UNAVAILABLE"; throw error; } }
  });
  const res = response();
  await failing(request("/api/ai/projects/project-1/generate", { body: { provider: "missing", prompt: "hello" } }), res);
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).error.includes("secret"), false);
});

test("passes a cancellation signal to the AI service when the client disconnects", async () => {
  let receivedSignal;
  const cancellable = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    service: { async generate(input) {
      receivedSignal = input.signal;
      return new Promise((resolve, reject) => input.signal.addEventListener("abort", () => reject(Object.assign(new Error("cancelled"), { code: "AI_REQUEST_CANCELLED", status: 499 })), { once: true }));
    } }
  });
  const req = request("/api/ai/projects/project-1/generate", { body: { provider: "test", prompt: "hello" } });
  const res = response();
  const pending = cancellable(req, res);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(receivedSignal.aborted, false);
  req.emit("aborted");
  await pending;
  assert.equal(receivedSignal.aborted, true);
  assert.equal(res.statusCode, null);
});

test("does not attempt to write an error response after a client disconnect", async () => {
  const disconnected = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    service: { async generate() { throw Object.assign(new Error("cancelled"), { code: "AI_REQUEST_CANCELLED", status: 499 }); } }
  });
  const req = request("/api/ai/projects/project-1/generate", { body: { provider: "test", prompt: "hello" } });
  const res = response();
  res.destroyed = true;
  await disconnected(req, res);
  assert.equal(res.statusCode, null);
});

test("returns project-authorized daily AI usage without exposing prompts", async () => {
  const usageCalls = [];
  const usageHandler = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess(input) {
      assert.equal(input.projectId, "project-1");
      assert.equal(input.permission, "ai:use");
      return { authorized: true, userId: "user-1" };
    }},
    usageStore: { getUsage(projectId, periodStart) {
      usageCalls.push({ projectId, periodStart });
      return { requests: 3, inputChars: 120, outputChars: 240 };
    }},
    service: { limits: { maxRequestsPerDay: 10 }, async generate() { return {}; } }
  });
  const res = response();
  await usageHandler(request("/api/ai/projects/project-1/usage", { method: "GET" }), res);
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.deepEqual(body.usage, {
    periodStart: usageCalls[0].periodStart, requests: 3,
    inputChars: 120, outputChars: 240, dailyLimit: 10, remaining: 7
  });
  assert.equal(usageCalls[0].projectId, "project-1");
  assert.equal(Object.hasOwn(body, "prompt"), false);
});

test("denies daily AI usage when project authorization fails", async () => {
  const denied = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess() { throw new Error("denied"); } },
    usageStore: { getUsage() { throw new Error("must not be called"); } },
    service: { limits: { maxRequestsPerDay: 10 }, async generate() { return {}; } }
  });
  const res = response();
  await denied(request("/api/ai/projects/project-1/usage", { method: "GET" }), res);
  assert.equal(res.statusCode, 403);
});

test("rejects wrong methods for the AI usage endpoint", async () => {
  const res = response();
  await handler(request("/api/ai/projects/project-1/usage", { method: "POST", body: {} }), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "GET");
});


test("passes a server-side project API key to the AI request service", async () => {
  const calls = [];
  const keyHandler = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { throw new Error("session must not be used"); } },
    apiKeys: { verify() { throw new Error("generation key verification belongs to the AI service"); } },
    service: { async generate(input) {
      calls.push(input);
      return { requestId: "req-key", provider: input.provider, text: "API-key response" };
    } }
  });
  const req = request("/api/ai/projects/project-1/generate", {
    token: null, apiKey: "bb_live_test_key", body: { provider: "test-provider", prompt: "hello" }
  });
  delete req.headers.origin;
  const res = response();
  await keyHandler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].apiKeyToken, "bb_live_test_key");
  assert.equal(calls[0].securityContext, null);
  assert.equal(JSON.parse(res.body).result.text, "API-key response");
});

test("allows scoped API keys to read daily AI usage and records the request", async () => {
  const usageEvents = [];
  const keyHandler = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { throw new Error("session must not be used"); } },
    apiKeys: {
      verify(token, options) {
        assert.equal(token, "bb_live_usage_key");
        assert.equal(options.projectId, "project-1");
        assert.equal(options.requiredScope, "ai:use");
        return { keyId: "key-usage-1" };
      },
      recordUsage(event) { usageEvents.push(event); }
    },
    projectAuthorization: { projectStore: { async getProject(id) {
      return { id, owner_user_id: "owner-1" };
    }}},
    usageStore: { getUsage() { return { requests: 2, inputChars: 20, outputChars: 40 }; } },
    service: { limits: { maxRequestsPerDay: 10 }, async generate() { return {}; } }
  });
  const req = request("/api/ai/projects/project-1/usage", {
    method: "GET", token: null, apiKey: "bb_live_usage_key"
  });
  delete req.headers.origin;
  const res = response();
  await keyHandler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).usage.remaining, 8);
  assert.deepEqual(usageEvents, [{
    keyId: "key-usage-1", projectId: "project-1", method: "GET",
    route: "/api/ai/projects/project-1/usage"
  }]);
});

test("rejects cross-origin API-key requests when an Origin header is present", async () => {
  const req = request("/api/ai/projects/project-1/generate", {
    token: null, apiKey: "bb_live_test_key", origin: "https://attacker.example",
    body: { provider: "test-provider", prompt: "hello" }
  });
  const res = response();
  await handler(req, res);
  assert.equal(res.statusCode, 403);
  assert.equal(JSON.parse(res.body).code, "ORIGIN_NOT_ALLOWED");
});


test("allows same-origin session usage GET requests when browsers omit the Origin header", async () => {
  const usageHandler = createAiRoutes({
    allowedOrigins: ["https://balaadrianbevan.github.io", "https://balabase-staging.onrender.com"],
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess() { return { authorized: true }; } },
    usageStore: { getUsage() { return { requests: 0, inputChars: 0, outputChars: 0 }; } },
    service: { limits: { maxRequestsPerDay: 100 }, async generate() { return {}; } }
  });
  const req = request("/api/ai/projects/project-1/usage", { method: "GET" });
  delete req.headers.origin;
  const res = response();
  await usageHandler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).success, true);
});

test("still rejects untrusted Origin headers on read-only session usage requests", async () => {
  const usageHandler = createAiRoutes({
    allowedOrigins: ["https://balabase-staging.onrender.com"],
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess() { return { authorized: true }; } },
    usageStore: { getUsage() { return { requests: 0, inputChars: 0, outputChars: 0 }; } },
    service: { limits: { maxRequestsPerDay: 100 }, async generate() { return {}; } }
  });
  const res = response();
  await usageHandler(request("/api/ai/projects/project-1/usage", {
    method: "GET", origin: "https://attacker.example"
  }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(JSON.parse(res.body).code, "ORIGIN_NOT_ALLOWED");
});

test("returns a correlation ID and logs only safe BalaAI failure diagnostics", async () => {
  const entries = [];
  const diagnosticHandler = createAiRoutes({
    allowedOrigin: "https://console.example",
    logger: { error(value) { entries.push(JSON.parse(value)); } },
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    service: { async generate() {
      const error = new Error("must not be logged");
      error.status = 503;
      error.code = "AI_PROVIDER_HTTP_ERROR";
      error.requestId = "request-correlation-1";
      error.upstreamStatus = 401;
      throw error;
    } }
  });
  const res = response();
  await diagnosticHandler(request("/api/ai/projects/project-1/generate", {
    body: { provider: "test-provider", prompt: "private prompt must not appear" }
  }), res);
  const payload = JSON.parse(res.body);
  assert.equal(payload.requestId, "request-correlation-1");
  assert.deepEqual(entries, [{
    event: "balabase.ai.generation_failed",
    requestId: "request-correlation-1",
    code: "AI_PROVIDER_HTTP_ERROR",
    status: 503,
    upstreamStatus: 401
  }]);
  assert.equal(JSON.stringify(entries).includes("private prompt"), false);
  assert.equal(JSON.stringify(entries).includes("must not be logged"), false);
});


test("persists AI conversations through authenticated, project-scoped history routes", async () => {
  const records = new Map();
  const conversationStore = {
    list({ projectId, userId }) {
      return [...records.values()].filter(row => row.projectId === projectId && row.userId === userId);
    },
    create(input) {
      const row = { id: "conversation-1", ...input, createdAt: 1, updatedAt: 1 };
      records.set(row.id, row);
      return row;
    },
    get({ id, projectId, userId }) {
      const row = records.get(id);
      return row && row.projectId === projectId && row.userId === userId ? row : null;
    },
    update(input) {
      const row = this.get(input);
      if (!row) return null;
      const next = { ...row, ...input, updatedAt: 2 };
      records.set(row.id, next);
      return next;
    },
    delete(input) {
      const row = this.get(input);
      return row ? records.delete(row.id) : false;
    }
  };
  const historyHandler = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess({ projectId }) {
      return { authorized: true, userId: projectId === "project-1" ? "owner-1" : "owner-2" };
    } },
    conversationStore,
    service: { async generate() { return { text: "unused" }; } }
  });
  const created = response();
  await historyHandler(request("/api/ai/projects/project-1/conversations", {
    method: "POST", body: { title: "Database", messages: [{ role: "user", content: "Explain ACID" }] }
  }), created);
  assert.equal(created.statusCode, 201);
  const id = JSON.parse(created.body).conversation.id;

  const listed = response();
  await historyHandler(request("/api/ai/projects/project-1/conversations", { method: "GET" }), listed);
  assert.equal(JSON.parse(listed.body).conversations.length, 1);

  const crossOwner = response();
  await historyHandler(request("/api/ai/projects/project-2/conversations/" + id, { method: "GET" }), crossOwner);
  assert.equal(crossOwner.statusCode, 404);

  const renamed = response();
  await historyHandler(request("/api/ai/projects/project-1/conversations/" + id, {
    method: "PATCH", body: { title: "Transactions" }
  }), renamed);
  assert.equal(JSON.parse(renamed.body).conversation.title, "Transactions");

  const deleted = response();
  await historyHandler(request("/api/ai/projects/project-1/conversations/" + id, { method: "DELETE" }), deleted);
  assert.equal(JSON.parse(deleted.body).deleted, true);
});

test("requires a trusted user session for cloud conversation history", async () => {
  const historyHandler = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess() { return { authorized: true, userId: "owner-1" }; } },
    conversationStore: { list() { return []; }, create() { return {}; } },
    service: { async generate() { return {}; } }
  });
  const denied = response();
  await historyHandler(request("/api/ai/projects/project-1/conversations", { method: "GET", token: null }), denied);
  assert.equal(denied.statusCode, 401);
});


test("reports enabled AI provider health only to an authorized project session", async () => {
  const checks = [];
  const providersHandler = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess(input) {
      assert.equal(input.projectId, "project-1");
      assert.equal(input.permission, "ai:use");
      return { authorized: true, userId: "owner-1" };
    } },
    service: {
      registry: {
        list() {
          return [{ name: "openai-compatible", enabled: true }, { name: "disabled", enabled: false }];
        },
        get(name) {
          checks.push(name);
          return { async checkHealth() { return name === "openai-compatible"; } };
        }
      },
      async generate() { return {}; }
    }
  });
  const res = response();
  await providersHandler(request("/api/ai/projects/project-1/providers", { method: "GET" }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), {
    success: true,
    providers: [
      { name: "openai-compatible", enabled: true, healthy: true },
      { name: "disabled", enabled: false, healthy: null }
    ],
    healthyProviderCount: 1
  });
  assert.deepEqual(checks, ["openai-compatible"]);
});

test("provider diagnostics deny unauthorized projects and API-key-only callers", async () => {
  const denied = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess() { throw new Error("denied"); } },
    service: { registry: { list() { return []; }, get() {} }, async generate() { return {}; } }
  });
  const forbidden = response();
  await denied(request("/api/ai/projects/project-1/providers", { method: "GET" }), forbidden);
  assert.equal(forbidden.statusCode, 403);
  assert.equal(JSON.parse(forbidden.body).code, "AI_ACCESS_DENIED");

  const apiKeyOnly = response();
  const req = request("/api/ai/projects/project-1/providers", {
    method: "GET", token: null, apiKey: "bb_live_test_key"
  });
  delete req.headers.origin;
  await denied(req, apiKeyOnly);
  assert.equal(apiKeyOnly.statusCode, 401);
});

test("provider diagnostics return an unhealthy state without exposing upstream errors", async () => {
  const diagnostics = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    projectAuthorization: { async requireAccess() { return { authorized: true, userId: "owner-1" }; } },
    service: {
      registry: {
        list() { return [{ name: "openai-compatible", enabled: true }]; },
        get() { return { async checkHealth() { throw new Error("private endpoint and secret"); } }; }
      },
      async generate() { return {}; }
    }
  });
  const res = response();
  await diagnostics(request("/api/ai/projects/project-1/providers", { method: "GET" }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body).providers, [
    { name: "openai-compatible", enabled: true, healthy: false }
  ]);
  assert.equal(res.body.includes("private endpoint"), false);
  assert.equal(res.body.includes("secret"), false);
});

test("provider diagnostics accept GET only", async () => {
  const res = response();
  await handler(request("/api/ai/projects/project-1/providers", { method: "POST", body: {} }), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "GET");
});


test("generates personal BalaAI responses for an authenticated account without project authorization", async () => {
  const calls = [];
  const trustedSessions = new BalaBaseSecurityContext({
    async validateSession() {
      return { userId: "account_123", expiresAt: Date.now() + 60_000 };
    }
  });
  const personal = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: trustedSessions,
    projectAuthorization: {
      async requireAccess() { throw new Error("personal chat must not require a project"); }
    },
    service: {
      async generate(input) {
        calls.push(input);
        return { provider: input.provider, text: "Personal response" };
      }
    }
  });
  const res = response();
  await personal(request("/api/ai/personal/generate", {
    token: "valid-session-token-123456789012",
    body: { provider: "test-provider", messages: [{ role: "user", content: "Hello BalaAI" }] }
  }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).result.text, "Personal response");
  assert.equal(calls[0].accountId, "account_123");
  assert.equal(calls[0].projectId, null);
});

test("personal BalaAI route rejects API-key-only and untrusted account identities", async () => {
  const personal = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    service: { async generate() { throw new Error("must not generate"); } }
  });
  const noSession = response();
  const apiKeyRequest = request("/api/ai/personal/generate", {
    token: null, apiKey: "bb_live_test_key", body: { provider: "test", prompt: "hello" }
  });
  await personal(apiKeyRequest, noSession);
  assert.equal(noSession.statusCode, 401);

  const noIdentity = response();
  await personal(request("/api/ai/personal/generate", {
    body: { provider: "test", prompt: "hello" }
  }), noIdentity);
  assert.equal(noIdentity.statusCode, 401);
});


test("streams authenticated AI deltas as server-sent events", async () => {
  const streaming = createAiRoutes({
    allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    service: { async generate(input) {
      assert.equal(typeof input.onChunk, "function");
      input.onChunk("Hello ");
      input.onChunk("world");
      return { requestId: "req-stream", provider: "test", model: "test-model", text: "Hello world", usage: { outputChars: 11 } };
    } }
  });
  const res = response();
  await streaming(request("/api/ai/projects/project-1/generate", {
    accept: "text/event-stream", body: { provider: "test", prompt: "hello" }
  }), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["Content-Type"], /text\/event-stream/);
  const events = res.chunks.join("");
  assert.match(events, /"type":"delta","text":"Hello "/);
  assert.match(events, /"type":"delta","text":"world"/);
  assert.match(events, /"type":"done"/);
  assert.equal(res.writableEnded, true);
});


test("streams a safe correlation ID and logs sanitized diagnostics when AI generation fails", async () => {
  const entries = [];
  const failingStream = createAiRoutes({
    allowedOrigin: "https://console.example",
    logger: { error(value) { entries.push(JSON.parse(value)); } },
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({ trusted: true }); } },
    service: { async generate() {
      const error = new Error("private upstream credential and prompt details");
      error.status = 503;
      error.code = "AI_PROVIDER_HTTP_ERROR";
      error.requestId = "stream-failure-123";
      error.upstreamStatus = 429;
      throw error;
    } }
  });
  const res = response();
  await failingStream(request("/api/ai/personal/generate", {
    accept: "text/event-stream",
    body: { provider: "test-provider", prompt: "private prompt text" }
  }), res);
  const events = res.chunks.join("");
  assert.match(events, /"type":"error"/);
  assert.match(events, /"requestId":"stream-failure-123"/);
  assert.match(events, /"code":"AI_PROVIDER_HTTP_ERROR"/);
  assert.equal(events.includes("private upstream"), false);
  assert.deepEqual(entries, [{
    event: "balabase.ai.generation_failed",
    requestId: "stream-failure-123",
    code: "AI_PROVIDER_HTTP_ERROR",
    status: 503,
    upstreamStatus: 429
  }]);
  assert.equal(JSON.stringify(entries).includes("private prompt"), false);
});
