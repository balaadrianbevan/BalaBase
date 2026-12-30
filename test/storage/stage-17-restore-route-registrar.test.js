import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreRouteRegistrar
} from "../../src/storage/stage-17-restore-route-registrar.js";

test("registers restore route with security middleware first", () => {
  const calls = [];

  const registrar = new Stage17RestoreRouteRegistrar({
    controller: {
      handle: () => () => "restore-controller"
    },
    authenticationMiddleware: function authentication(req, res, next) { next(); },
    permissionMiddleware: function permission(req, res, next) { next(); }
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
  assert.equal(typeof calls[0][1], "function");
  assert.equal(typeof calls[0][2], "function");
  assert.equal(typeof calls[0][3], "function");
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