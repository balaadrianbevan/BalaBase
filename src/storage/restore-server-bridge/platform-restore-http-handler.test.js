import test from "node:test";
import assert from "node:assert/strict";
import { PlatformRestoreHttpHandler } from "./platform-restore-http-handler.js";
import { BalaBaseSecurityContext } from "../../security/security-context.js";

const snapshotId = "12345678-1234-1234-1234-123456789abc";
function request(body, options = {}) {
  const raw = Buffer.from(JSON.stringify(body));
  return {
    url: options.url ?? "/api/platform/database/restore",
    method: options.method ?? "POST",
    headers: {
      origin: options.origin ?? "https://app.example",
      "content-type": options.contentType ?? "application/json",
      cookie: options.cookie ?? "balabase_session=" + "s".repeat(48),
      "content-length": String(raw.length)
    },
    async *[Symbol.asyncIterator]() { yield raw; }
  };
}
function response() {
  return {
    headersSent: false,
    writableEnded: false,
    writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true; },
    end(value) { this.body = JSON.parse(value); this.writableEnded = true; }
  };
}
function harness(overrides = {}) {
  const calls = [];
  const authenticator = new BalaBaseSecurityContext({
    async validateSession(token) {
      assert.equal(token, "s".repeat(48));
      return { userId: "operator-1", expiresAt: Date.now() + 60000 };
    }
  });
  const handler = new PlatformRestoreHttpHandler({
    securityContextAuthenticator: authenticator,
    authorizationLifecycle: {
      async authorize(input) {
        calls.push(["authorize", input]);
        return {
          authorizationId: "authorization-1",
          principalId: input.principalId,
          action: input.action,
          resourceId: input.resourceId,
          projectId: null,
          operatorReference: input.operatorReference,
          confirmation: input.confirmation,
          consumed: true
        };
      }
    },
    coordinator: {
      validateRequest(input) { calls.push(["validate", input]); return input; },
      async restore(input) {
        calls.push(["restore", input]);
        return { success: true, isolated: true, cutoverPerformed: false };
      }
    },
    allowedOrigin: "https://app.example",
    recordExecution: async event => calls.push(["audit", event]),
    isPlatformOperator: () => true,
    getLatestBackupSet: async () => ({ backupSetId: snapshotId, backupSetSha256: "b".repeat(64), targetCount: 3, verified: true }),
    ...overrides
  });
  return { handler, calls };
}
const body = {
  backupSetId: snapshotId,
  backupSetSha256: "b".repeat(64),
  operatorReference: "incident-1",
  confirmation: "RESTORE_ALL_DATABASES"
};
test("routes authenticated platform restore through consumed operator authorization before execution", async () => {
  const h = harness(), res = response();
  await h.handler.handle(request(body), res);
  assert.equal(res.status, 200);
  assert.deepEqual(h.calls.map(c => c[0]), ["validate", "authorize", "restore", "audit"]);
  assert.equal(h.calls[1][1].projectId, null);
  assert.equal(h.calls[1][1].action, "platform.database.restore");
  assert.equal(h.calls[2][1].authorization.consumed, true);
  assert.equal(res.body.result.cutoverPerformed, false);
});
test("rejects missing session, untrusted identity, bad origin and unsupported methods", async () => {
  const h = harness();
  for (const [req, expected] of [
    [request(body, { cookie: "" }), 401],
    [request(body, { origin: "https://evil.example" }), 403],
    [request(body, { method: "GET" }), 405]
  ]) {
    const res = response();
    await h.handler.handle(req, res);
    assert.equal(res.status, expected);
  }
  assert.deepEqual(h.calls.map(call => call[0]), ["validate"]);
});
test("does not execute restore when operator authorization is denied", async () => {
  const h = harness({
    authorizationLifecycle: { async authorize() { throw new Error("Platform operator authorization denied."); } }
  });
  const res = response();
  await h.handler.handle(request(body), res);
  assert.equal(res.status, 403);
  assert.equal(h.calls.some(c => c[0] === "restore"), false);
});
test("rejects client-controlled fields and malformed confirmation", async () => {
  const h = harness();
  for (const payload of [{ ...body, destinationPath: "/tmp/evil" }, { ...body, confirmation: "yes" }]) {
    const res = response();
    await h.handler.handle(request(payload), res);
    assert.equal(res.status, 400);
  }
  assert.equal(h.calls.length, 0);
});
test("leaves unrelated routes for the native server", async () => {
  const h = harness(), res = response();
  assert.equal(await h.handler.handle(request(body, { url: "/api/database/health" }), res), false);
  assert.equal(res.writableEnded, false);
});

test("exposes the latest verified backup-set reference only to an authenticated platform operator", async () => {
  const h = harness(), res = response();
  await h.handler.handle(request({}, { url: "/api/platform/database/backup-sets/latest", method: "GET" }), res);
  assert.equal(res.status, 200);
  assert.equal(res.body.backupSet.backupSetId, snapshotId);

  const denied = harness({ isPlatformOperator: () => false });
  const deniedResponse = response();
  await denied.handler.handle(request({}, { url: "/api/platform/database/backup-sets/latest", method: "GET" }), deniedResponse);
  assert.equal(deniedResponse.status, 403);
});
