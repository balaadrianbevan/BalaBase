import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestorePermissionMiddleware
} from "../../src/storage/stage-17-restore-permission-middleware.js";

function createResponse() {
  return {
    statusCode: null,
    body: null,

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    }
  };
}

test("allows request when trusted permission check succeeds", async () => {
  const middleware = new Stage17RestorePermissionMiddleware({
    identityProvider: {
      resolve: async () => ({
        principalId: "user-1",
        projectId: "project-1"
      })
    },
    checkPermission: async (request) => {
      assert.equal(request.permission, "database:restore");
      return true;
    }
  });

  const request = {};
  const response = createResponse();
  let nextCalled = false;

  await middleware.handle()(
    request,
    response,
    () => {
      nextCalled = true;
    }
  );

  assert.equal(nextCalled, true);
  assert.equal(request.stage17TrustedIdentity.principalId, "user-1");
});

test("denies request when permission check fails", async () => {
  const middleware = new Stage17RestorePermissionMiddleware({
    identityProvider: {
      resolve: async () => ({
        principalId: "user-1",
        projectId: "project-1"
      })
    },
    checkPermission: async () => false
  });

  const response = createResponse();
  let nextCalled = false;

  await middleware.handle()(
    {},
    response,
    () => {
      nextCalled = true;
    }
  );

  assert.equal(response.statusCode, 403);
  assert.equal(nextCalled, false);
});

test("fails closed when identity provider throws", async () => {
  const middleware = new Stage17RestorePermissionMiddleware({
    identityProvider: {
      resolve: async () => {
        throw new Error("Authentication unavailable");
      }
    },
    checkPermission: async () => true
  });

  const response = createResponse();

  await middleware.handle()({}, response, () => {});

  assert.equal(response.statusCode, 403);
});
