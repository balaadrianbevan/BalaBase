import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createAiRoutes } from "./ai-routes.js";

function request(url, { method = "POST", body = null, origin = "https://console.example", token = "valid-session-token-123456789", contentType = "application/json" } = {}) {
  const req = new EventEmitter();
  req.url = url; req.method = method;
  req.headers = { origin, cookie: token ? `balabase_session=${encodeURIComponent(token)}` : "", "content-type": contentType };
  req[Symbol.asyncIterator] = async function* () { if (body !== null) yield Buffer.from(JSON.stringify(body)); };
  return req;
}
function response() {
  return {
    statusCode: null, headers: {}, body: null,
    writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
    end(value) { this.body = value; }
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

test("rejects missing sessions and cross-origin requests", async () => {
  const unauthenticated = response();
  await handler(request("/api/ai/projects/project-1/generate", { token: null, body: { provider: "test", prompt: "hello" } }), unauthenticated);
  assert.equal(unauthenticated.statusCode, 401);
  const crossOrigin = response();
  await handler(request("/api/ai/projects/project-1/generate", { origin: "https://attacker.example", body: { provider: "test", prompt: "hello" } }), crossOrigin);
  assert.equal(crossOrigin.statusCode, 403);
});

test("rejects wrong methods, unknown fields and malformed project paths", async () => {
  const wrongMethod = response();
  await handler(request("/api/ai/projects/project-1/generate", { method: "GET" }), wrongMethod);
  assert.equal(wrongMethod.statusCode, 405);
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
