import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createFunctionJobRoutes } from "./function-job-routes.js";

function request(url, { method = "POST", body = null, origin = "https://console.example", token = "valid-session-token-123456789", contentType = "application/json" } = {}) {
  const req = new EventEmitter();
  req.url = url; req.method = method;
  req.headers = { origin, cookie: token ? `balabase_session=${encodeURIComponent(token)}` : "", "content-type": contentType };
  req[Symbol.asyncIterator] = async function* () { if (body !== null) yield Buffer.from(JSON.stringify(body)); };
  return req;
}
function response() {
  return { statusCode: null, headers: {}, body: null,
    writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
    end(value) { this.body = value; } };
}

const calls = [];
const queue = {
  enqueue(input) { const job = { id: "job-1", status: "queued", ...input }; calls.push(job); return job; },
  listProject(projectId, limit) { return [{ projectId, limit, id: "job-1" }]; }
};
const permissions = [];
const handler = createFunctionJobRoutes({
  queue,
  allowedOrigin: "https://console.example",
  securityContextAuthenticator: {
    async authenticateSession(token) {
      if (token !== "valid-session-token-123456789") throw new Error("invalid");
      return Object.freeze({ trusted: true });
    }
  },
  projectAuthorization: {
    async requireAccess(input) {
      permissions.push(input);
      return { authorized: true, userId: "user-1" };
    }
  }
});

test("queues a bounded project function job using trusted session context", async () => {
  const res = response();
  await handler(request("/api/functions/projects/project-1/jobs", {
    body: { functionName: "thumbnail.process", payload: { fileId: "file-1" }, maxAttempts: 2 }
  }), res);
  assert.equal(res.statusCode, 202);
  assert.equal(JSON.parse(res.body).job.projectId, "project-1");
  assert.equal(calls.length, 1);
  assert.equal(permissions.at(-1).permission, "function:invoke");
});

test("lists jobs only after project read authorization, without requiring an unsafe-method origin header", async () => {
  const res = response();
  const req = request("/api/functions/projects/project-1/jobs?limit=12", { method: "GET" });
  delete req.headers.origin;
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).jobs[0].limit, 12);
  assert.equal(permissions.at(-1).permission, "function:read");
});

test("rejects missing sessions, cross-origin requests and unauthorized access", async () => {
  const missing = response();
  await handler(request("/api/functions/projects/project-1/jobs", { token: null, body: {} }), missing);
  assert.equal(missing.statusCode, 401);
  const crossOrigin = response();
  await handler(request("/api/functions/projects/project-1/jobs", { origin: "https://attacker.example", body: {} }), crossOrigin);
  assert.equal(crossOrigin.statusCode, 403);
  const deniedHandler = createFunctionJobRoutes({
    queue, allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return {}; } },
    projectAuthorization: { async requireAccess() { throw new Error("denied"); } }
  });
  const denied = response();
  await deniedHandler(request("/api/functions/projects/project-1/jobs", { body: { functionName: "test.run" } }), denied);
  assert.equal(denied.statusCode, 403);
});

test("rejects unsupported fields, invalid names, attempts and paths", async () => {
  for (const body of [
    { functionName: "test.run", userId: "forged" },
    { functionName: "bad name" },
    { functionName: "test.run", maxAttempts: 11 }
  ]) {
    const res = response();
    await handler(request("/api/functions/projects/project-1/jobs", { body }), res);
    assert.equal(res.statusCode, 400);
  }
  const path = response();
  await handler(request("/api/functions/projects/%2Fother/jobs", { body: { functionName: "test.run" } }), path);
  assert.equal(path.statusCode, 404);
});
