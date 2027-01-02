import test from "node:test";
import assert from "node:assert/strict";
import { AiToolRegistry, AiToolRegistryError } from "./ai-tool-registry.js";

function fixture({ authorize = async () => ({ authorized: true, userId: "user-1" }),
  audit = null, verifyConfirmation = async ({ token }) => token === "valid-confirmation-token", timeoutMs = 1000 } = {}) {
  const events = [];
  const registry = new AiToolRegistry({ authorize, audit: audit ?? (event => events.push(event)), verifyConfirmation, timeoutMs });
  return { registry, events };
}
function register(registry, overrides = {}) {
  let calls = 0;
  registry.register({
    name: "database.inspect",
    description: "Inspect the current project's database metadata.",
    permission: "database:read",
    risk: "read",
    inputSchema: {
      type: "object",
      properties: { collection: { type: "string", minLength: 1, maxLength: 80 } },
      required: ["collection"],
      additionalProperties: false
    },
    async execute({ input, userId, projectId }) {
      calls += 1;
      return { collection: input.collection, userId, projectId };
    },
    ...overrides
  });
  return () => calls;
}

test("registers tools and exposes model-safe descriptions without executable functions", () => {
  const { registry } = fixture();
  register(registry);
  const [tool] = registry.describe();
  assert.equal(tool.name, "database.inspect");
  assert.equal(tool.permission, "database:read");
  assert.equal(Object.hasOwn(tool, "execute"), false);
  assert.equal(tool.inputSchema.additionalProperties, false);
});

test("rejects duplicate or unsafe tool definitions", () => {
  const { registry } = fixture();
  register(registry);
  assert.throws(() => register(registry), { code: "DUPLICATE_AI_TOOL" });
  assert.throws(() => registry.register({
    name: "bad name", description: "bad", permission: "database:read",
    risk: "read", inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute() {}
  }), { code: "INVALID_TOOL_DEFINITION" });
});

test("validates tool inputs before authorizing or executing", async () => {
  const { registry } = fixture();
  let calls = 0;
  register(registry);
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "users", injected: true }, projectId: "p1"
  }), { code: "INVALID_TOOL_INPUT" });
  await assert.rejects(registry.execute({
    name: "database.inspect", input: {}, projectId: "p1"
  }), { code: "INVALID_TOOL_INPUT" });
  assert.equal(calls, 0);
});

test("authorizes every execution and scopes the tool to the verified project", async () => {
  const authorizations = [];
  const { registry, events } = fixture({
    authorize: async request => {
      authorizations.push(request);
      return { authorized: true, userId: "owner-1" };
    }
  });
  register(registry);
  const result = await registry.execute({
    name: "database.inspect", input: { collection: "orders" },
    securityContext: {}, projectId: "project-1"
  });
  assert.deepEqual(result.result, {
    collection: "orders", userId: "owner-1", projectId: "project-1"
  });
  assert.equal(authorizations.length, 1);
  assert.equal(authorizations[0].permission, "database:read");
  assert.deepEqual(events.map(event => event.event), ["started", "completed"]);
});

test("fails closed on denied permissions and audit startup failure", async () => {
  const denied = fixture({ authorize: async () => ({ authorized: false }) });
  register(denied.registry);
  await assert.rejects(denied.registry.execute({
    name: "database.inspect", input: { collection: "orders" }, projectId: "p1"
  }), { code: "AI_TOOL_ACCESS_DENIED" });

  const unavailable = fixture({ audit: async () => { throw new Error("offline"); } });
  register(unavailable.registry);
  await assert.rejects(unavailable.registry.execute({
    name: "database.inspect", input: { collection: "orders" }, projectId: "p1"
  }), { code: "TOOL_AUDIT_UNAVAILABLE" });
});

test("requires explicit confirmation for write and destructive tools", async () => {
  const { registry } = fixture();
  register(registry, { name: "database.delete-record", risk: "destructive" });
  const input = { collection: "orders" };
  await assert.rejects(registry.execute({
    name: "database.delete-record", input, projectId: "p1"
  }), { code: "TOOL_CONFIRMATION_REQUIRED" });
  const result = await registry.execute({
    name: "database.delete-record", input, projectId: "p1", confirmationToken: "valid-confirmation-token"
  });
  assert.equal(result.name, "database.delete-record");
});

test("does not run when authorization is denied, even after confirmation", async () => {
  const { registry } = fixture({ authorize: async () => { throw new Error("denied"); } });
  register(registry, { name: "database.write-record", risk: "write" });
  await assert.rejects(registry.execute({
    name: "database.write-record", input: { collection: "orders" },
    projectId: "p1", confirmationToken: "valid-confirmation-token"
  }), { code: "AI_TOOL_ACCESS_DENIED" });
});

test("rejects unknown tools and invalid scopes", async () => {
  const { registry } = fixture();
  await assert.rejects(registry.execute({
    name: "shell.exec", input: {}, projectId: "p1"
  }), { code: "AI_TOOL_UNAVAILABLE" });
  register(registry);
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" }
  }), { code: "INVALID_TOOL_SCOPE" });
});

test("times out tool execution and signals the adapter", async () => {
  const { registry } = fixture({ timeoutMs: 100 });
  let signal;
  register(registry, { execute: ({ signal: received }) => {
    signal = received;
    return new Promise(() => {});
  }});
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" }, projectId: "p1"
  }), { code: "TOOL_TIMEOUT", status: 504 });
  assert.equal(signal.aborted, true);
});

test("propagates client cancellation", async () => {
  const { registry } = fixture();
  let signal;
  register(registry, { execute: ({ signal: received }) => {
    signal = received;
    return new Promise(() => {});
  }});
  const client = new AbortController();
  const pending = registry.execute({
    name: "database.inspect", input: { collection: "orders" },
    projectId: "p1", signal: client.signal
  });
  await new Promise(resolve => setImmediate(resolve));
  client.abort();
  await assert.rejects(pending, { code: "TOOL_CANCELLED", status: 499 });
  assert.equal(signal.aborted, true);
});

test("bounds tool input and output and records failed executions", async () => {
  const { registry, events } = fixture();
  register(registry, { execute: async () => "x".repeat(70 * 1024) });
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" }, projectId: "p1"
  }), { code: "TOOL_RESULT_TOO_LARGE" });
  assert.equal(events.at(-1).event, "failed");
  assert.equal(events.at(-1).code, "TOOL_RESULT_TOO_LARGE");
});

test("does not pass raw tool input to audit events", async () => {
  const { registry, events } = fixture();
  register(registry);
  await registry.execute({
    name: "database.inspect", input: { collection: "private-name" }, projectId: "p1"
  });
  assert.equal(JSON.stringify(events).includes("private-name"), false);
});

test("requires confirmation for writes by default", async () => {
  const { registry } = fixture();
  register(registry, { risk: "write" });
  assert.equal(registry.get("database.inspect").requiresConfirmation, true);
});

test("requires explicit audit and confirmation verification adapters at construction", () => {
  const authorize = async () => ({ authorized: true, userId: "user-1" });
  const audit = async () => {};
  assert.throws(() => new AiToolRegistry({ authorize, audit }), /authorization, audit and timeout configuration are required/);
  assert.throws(() => new AiToolRegistry({ authorize, verifyConfirmation: async () => true }), /authorization, audit and timeout configuration are required/);
});

test("requires exactly one validated account or project scope", async () => {
  const { registry } = fixture();
  register(registry);
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" },
    accountId: "account-1", projectId: "project-1"
  }), { code: "INVALID_TOOL_SCOPE" });
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" }, accountId: "../invalid"
  }), { code: "INVALID_TOOL_SCOPE" });
});

test("binds confirmation verification to the exact scope and input hash", async () => {
  const checks = [];
  const { registry } = fixture({ verifyConfirmation: async request => {
    checks.push(request);
    return request.inputHash === "expected-hash";
  }});
  register(registry, { risk: "write" });
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" },
    projectId: "project-1", confirmationToken: "valid-confirmation-token"
  }), { code: "TOOL_CONFIRMATION_REQUIRED" });
  assert.equal(checks[0].scope.type, "project");
  assert.equal(checks[0].scope.id, "project-1");
  assert.match(checks[0].inputHash, /^[a-f0-9]{64}$/);
});

test("rejects client booleans and invalid confirmation tokens for write tools", async () => {
  const { registry } = fixture();
  register(registry, { risk: "write" });
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" }, projectId: "p1", confirmed: true
  }), { code: "TOOL_CONFIRMATION_REQUIRED" });
  await assert.rejects(registry.execute({
    name: "database.inspect", input: { collection: "orders" }, projectId: "p1", confirmationToken: "forged-token-value-123456"
  }), { code: "TOOL_CONFIRMATION_REQUIRED" });
});
