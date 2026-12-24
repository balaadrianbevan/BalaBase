import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreRouteDispatcher
} from "../../../src/storage/restore-server-bridge/restore-route-dispatcher.js";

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

function createDispatcher(overrides = {}) {
  const calls = { handler: 0 };

  const dispatcher = new RestoreRouteDispatcher({
    matcher: {
      match: () => ({ projectId: "project-1" })
    },

    originPolicy: {
      validate: () => true
    },

    handler: {
      handle: async () => {
        calls.handler += 1;
        return true;
      }
    },

    ...overrides
  });

  return { dispatcher, calls };
}

test("dispatches an authorized-origin restore request", async () => {
  const { dispatcher, calls } = createDispatcher();

  const handled = await dispatcher.handle({
    url: "/api/database/projects/project-1/restore",
    method: "POST",
    headers: { origin: "https://example.com" }
  }, responseMock());

  assert.equal(handled, true);
  assert.equal(calls.handler, 1);
});

test("rejects an invalid origin before calling handler", async () => {
  const { dispatcher, calls } = createDispatcher({
    originPolicy: {
      validate: () => false
    }
  });

  const response = responseMock();

  await dispatcher.handle({
    url: "/api/database/projects/project-1/restore",
    method: "POST",
    headers: {}
  }, response);

  assert.equal(response.status, 403);
  assert.equal(calls.handler, 0);
});

test("rejects non-POST methods", async () => {
  const { dispatcher, calls } = createDispatcher();

  const response = responseMock();

  await dispatcher.handle({
    url: "/api/database/projects/project-1/restore",
    method: "GET",
    headers: {}
  }, response);

  assert.equal(response.status, 405);
  assert.equal(calls.handler, 0);
});

test("ignores unrelated routes", async () => {
  const { dispatcher, calls } = createDispatcher({
    matcher: {
      match: () => null
    }
  });

  const handled = await dispatcher.handle({
    url: "/api/database/projects/project-1",
    method: "GET",
    headers: {}
  }, responseMock());

  assert.equal(handled, false);
  assert.equal(calls.handler, 0);
});
