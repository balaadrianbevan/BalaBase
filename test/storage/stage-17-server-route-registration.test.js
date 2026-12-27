import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17ServerRouteRegistration
} from "../../src/storage/stage-17-server-route-registration.js";

test("registers middleware in security order", () => {
  const calls = [];

  const authentication = () => {};
  const readiness = () => {};
  const permission = () => {};
  const controller = () => {};

  const registration = new Stage17ServerRouteRegistration({
    authenticationMiddleware: authentication,
    readinessMiddleware: readiness,
    permissionMiddleware: permission,
    controller
  });

  const app = {
    post(...args) {
      calls.push(args);
    }
  };

  const result = registration.register(app);

  assert.equal(result.method, "POST");
  assert.deepEqual(
    calls[0].slice(1),
    [authentication, readiness, permission, controller]
  );
});

test("rejects duplicate registration", () => {
  const registration = new Stage17ServerRouteRegistration({
    authenticationMiddleware() {},
    readinessMiddleware() {},
    permissionMiddleware() {},
    controller() {}
  });

  const app = { post() {} };

  registration.register(app);

  assert.throws(() => registration.register(app));
});
