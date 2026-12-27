import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreRouteRegistrar
} from "../../src/storage/stage-17-restore-route-registrar.js";

test("registers restore route with security middleware first", () => {
  const calls = [];
  const authenticationMiddleware = (_request, _response, next) => next();
  const permissionMiddleware = (_request, _response, next) => next();

  const registrar = new Stage17RestoreRouteRegistrar({
    controller: {
      handle: () => "restore-controller"
    },
    authenticationMiddleware,
    permissionMiddleware
  });

  const app = {
    post(...args) {
      calls.push(args);
    }
  };

  const result = registrar.register(app);

  assert.equal(result.registered, true);
  assert.equal(result.method, "POST");
  assert.equal(
    calls[0][0],
    "/api/database/restore/recovery"
  );
  assert.equal(calls[0][1], authenticationMiddleware);
  assert.equal(calls[0][2], permissionMiddleware);
  assert.equal(calls[0][3], "restore-controller");
});

test("supports an explicitly configured route path", () => {
  let registeredPath;

  const registrar = new Stage17RestoreRouteRegistrar({
    controller: {
      handle: () => () => {}
    },
    authenticationMiddleware: () => {},
    permissionMiddleware: () => {},
    path: "/internal/restore"
  });

  registrar.register({
    post(path) {
      registeredPath = path;
    }
  });

  assert.equal(registeredPath, "/internal/restore");
});

test("rejects missing or non-function security middleware", () => {
  const controller = {
    handle: () => () => {}
  };

  assert.throws(
    () => new Stage17RestoreRouteRegistrar({ controller }),
    /Authentication and permission middleware are required/
  );

  assert.throws(
    () => new Stage17RestoreRouteRegistrar({
      controller,
      authenticationMiddleware: "authentication",
      permissionMiddleware: () => {}
    }),
    /Authentication and permission middleware are required/
  );
});

test("rejects an incompatible application", () => {
  const registrar = new Stage17RestoreRouteRegistrar({
    controller: {
      handle: () => () => {}
    },
    authenticationMiddleware: () => {},
    permissionMiddleware: () => {}
  });

  assert.throws(() => registrar.register({}));
});
