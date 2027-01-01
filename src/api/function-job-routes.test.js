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
  listProject(projectId, limit) { return [{ projectId, limit, id: "job-1" }]; },
  get(id) { return calls.find(item => item.id === id) || null; }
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
    projectStore: { async getProject(projectId) { return { id: projectId, owner_user_id: "owner-1" }; } },
    async requireAccess(input) {
      permissions.push(input);
      return { authorized: true, userId: "user-1" };
    }
  },
  availableFunctions: ["thumbnail.process"],
  apiKeys: {
    verify(token, options) { return token === "valid-api-key" ? { keyId: "key-1", projectId: options.projectId } : null; },
    recordUsage(event) { calls.push({ usage: event }); }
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

test("accepts project-scoped function API keys with invoke and read scopes", async () => {
  const invoke = response();
  const req = request("/api/functions/projects/project-1/jobs", {
    token: null, body: { functionName: "thumbnail.process" }
  });
  req.headers.authorization = "Bearer valid-api-key";
  await handler(req, invoke);
  assert.equal(invoke.statusCode, 202);
  assert.equal(calls.findLast(item => item.usage)?.usage.method, "POST");

  const read = response();
  const get = request("/api/functions/projects/project-1/jobs", {
    method: "GET", token: null
  });
  get.headers.authorization = "Bearer valid-api-key";
  await handler(get, read);
  assert.equal(read.statusCode, 200);
  assert.equal(calls.findLast(item => item.usage)?.usage.method, "GET");
});

test("rejects function API keys without a valid scope", async () => {
  const deniedHandler = createFunctionJobRoutes({
    queue, allowedOrigin: "https://console.example",
    securityContextAuthenticator: { async authenticateSession() { return {}; } },
    projectAuthorization: { projectStore: { async getProject() { return { owner_user_id: "owner-1" }; } }, async requireAccess() { throw new Error("denied"); } },
    apiKeys: { verify() { return null; } }
  });
  const req = request("/api/functions/projects/project-1/jobs", { token: null, body: { functionName: "test.run" } });
  req.headers.authorization = "Bearer invalid-api-key";
  const res = response();
  await deniedHandler(req, res);
  assert.equal(res.statusCode, 401);
});

test("accepts only the exact JSON media type while allowing parameters", async () => {
  const valid = response();
  await handler(request("/api/functions/projects/project-1/jobs", {
    contentType: "Application/JSON; charset=utf-8",
    body: { functionName: "thumbnail.process" }
  }), valid);
  assert.equal(valid.statusCode, 202);

  for (const contentType of ["application/jsonp", "application/jsonx", "text/application/json", "application/xml", ""]) {
    const rejected = response();
    await handler(request("/api/functions/projects/project-1/jobs", {
      contentType,
      body: { functionName: "thumbnail.process" }
    }), rejected);
    assert.equal(rejected.statusCode, 415, contentType || "(missing content type)");
    assert.equal(JSON.parse(rejected.body).code, "UNSUPPORTED_MEDIA_TYPE");
  }
});


test("reads a single job only within its owning project", async () => {
  const created = response();
  await handler(request("/api/functions/projects/project-1/jobs", {
    body: { functionName: "thumbnail.process", payload: { fileId: "file-1" } }
  }), created);
  const jobId = JSON.parse(created.body).job.id;
  const read = response();
  await handler(request("/api/functions/projects/project-1/jobs/" + encodeURIComponent(jobId), { method: "GET" }), read);
  assert.equal(read.statusCode, 200);
  assert.equal(JSON.parse(read.body).job.id, jobId);

  const foreign = response();
  await handler(request("/api/functions/projects/project-2/jobs/" + encodeURIComponent(jobId), { method: "GET" }), foreign);
  assert.equal(foreign.statusCode, 404);
  assert.equal(JSON.parse(foreign.body).code, "JOB_NOT_FOUND");
});

test("rejects jobs that do not match the trusted runtime function registry", async () => {
  const res = response();
  await handler(request("/api/functions/projects/project-1/jobs", {
    body: { functionName: "customer.uploaded-script", payload: {} }
  }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).code, "FUNCTION_NOT_REGISTERED");
});
