import test from "node:test";
import assert from "node:assert/strict";

import {
  createRestoreServerRegistration
} from "../../../src/storage/restore-server-bridge/restore-server-registration.js";

function responseMock() {
  return {
    headersSent: false,
    writableEnded: false,
    status: null,
    body: null,
    writeHead(status) {
      this.status = status;
      this.headersSent = true;
    },
    end(body) {
      this.body = body;
      this.writableEnded = true;
    }
  };
}

function request(url = "/api/database/projects/project-1/restore", method = "POST") {
  return { url, method, headers: {}, socket: { remoteAddress: "127.0.0.1" } };
}

test("disabled registration claims the restore route and fails closed", async () => {
  const registration = createRestoreServerRegistration({ enabled: false });
  const response = responseMock();

  assert.equal(await registration.handle(request(), response), true);
  assert.equal(response.status, 503);
  assert.equal(JSON.parse(response.body).code, "REMOTE_RESTORE_DISABLED");
  assert.equal(await registration.health(), null);
});

test("enabled registration starts, rate-limits, routes, reports health and closes", async () => {
  const calls = { start: 0, handle: 0, health: 0, close: 0, limited: 0 };
  const registration = createRestoreServerRegistration({
    enabled: true,
    runtime: {
      start: async () => { calls.start += 1; },
      handle: async (_request, response) => {
        calls.handle += 1;
        response.writeHead(200);
        response.end(JSON.stringify({ success: true }));
      },
      health: async () => {
        calls.health += 1;
        return { healthy: true, checks: [{ index: 0, healthy: true }] };
      },
      close: async () => { calls.close += 1; }
    },
    rateLimiter: {
      middleware: handler => async (req, res) => {
        calls.limited += 1;
        return handler(req, res);
      }
    }
  });

  await registration.start();
  await registration.start();
  assert.equal(calls.start, 1);

  const response = responseMock();
  assert.equal(await registration.handle(request(), response), true);
  assert.equal(response.status, 200);
  assert.equal(calls.handle, 1);
  assert.equal(calls.limited, 1);

  assert.equal((await registration.health()).healthy, true);
  assert.equal(calls.health, 1);

  await registration.close();
  await registration.close();
  assert.equal(calls.close, 1);

  const closedResponse = responseMock();
  await registration.handle(request(), closedResponse);
  assert.equal(closedResponse.status, 503);
});

test("unrelated routes are not consumed by restore registration", async () => {
  const registration = createRestoreServerRegistration({ enabled: false });
  assert.equal(
    await registration.handle(request("/api/database/projects/project-1", "GET"), responseMock()),
    false
  );
});

test("malformed nested restore paths are not claimed by registration", async () => {
  const registration = createRestoreServerRegistration({ enabled: false });

  for (const path of [
    "/api/database/projects/project-1/extra/restore",
    "/api/database/projects/project-1/restore/extra/restore",
    "/api/database/projects/project-1/restore/extra"
  ]) {
    assert.equal(
      await registration.handle(request(path), responseMock()),
      false,
      path
    );
  }
});

test("enabled registration rejects missing runtime and rate limiter", () => {
  assert.throws(
    () => createRestoreServerRegistration({ enabled: true }),
    /runtime handler/
  );

  assert.throws(
    () => createRestoreServerRegistration({
      enabled: true,
      runtime: {
        handle() {},
        start() {},
        health() {},
        close() {}
      }
    }),
    /rate limiting/
  );
});
