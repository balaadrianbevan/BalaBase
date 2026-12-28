import test from "node:test";
import assert from "node:assert/strict";
import { createPlatformRestoreServerRegistration } from "./platform-restore-server-registration.js";

function response() {
  return { headersSent: false, writableEnded: false, writeHead(status) { this.status = status; this.headersSent = true; }, end(body) { this.body = body; this.writableEnded = true; } };
}
test("disabled platform restore route fails closed", async () => {
  const registration = createPlatformRestoreServerRegistration({ enabled: false });
  const res = response();
  assert.equal(await registration.handle({ url: "/api/platform/database/restore" }, res), true);
  assert.equal(res.status, 503);
  const latest = response();
  assert.equal(await registration.handle({ url: "/api/platform/database/backup-sets/latest", method: "GET" }, latest), true);
  assert.equal(latest.status, 503);
  assert.equal(await registration.handle({ url: "/api/database/x" }, response()), false);
});
test("enabled platform restore route is rate limited and delegates lifecycle", async () => {
  const calls = [];
  const runtime = {
    async handle(req, res) { calls.push("handle"); res.writeHead(200); res.end("{}"); return true; },
    health() { return { healthy: true }; },
    async close() { calls.push("close"); }
  };
  const registration = createPlatformRestoreServerRegistration({
    enabled: true,
    runtime,
    rateLimiter: { middleware: handler => async (...args) => { calls.push("limit"); return handler(...args); } }
  });
  const res = response();
  assert.equal(await registration.handle({ url: "/api/platform/database/restore" }, res), true);
  assert.deepEqual(calls, ["limit", "handle"]);
  assert.equal((await registration.health()).healthy, true);
  const latest = response();
  assert.equal(await registration.handle({ url: "/api/platform/database/backup-sets/latest", method: "GET" }, latest), true);
  assert.equal(latest.status, 200);
  await registration.close();
  assert.equal(calls.at(-1), "close");
});
