import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17ServerStartupGuard
} from "../../src/storage/stage-17-server-startup-guard.js";

test("starts only after readiness succeeds", async () => {
  let registered = false;

  const guard = new Stage17ServerStartupGuard({
    assertReady: async () => {},
    registerRoutes: async () => {
      registered = true;
      return { registered: true };
    }
  });

  const result = await guard.start({});

  assert.equal(result.started, true);
  assert.equal(registered, true);
});

test("does not register routes when readiness fails", async () => {
  let registered = false;

  const guard = new Stage17ServerStartupGuard({
    assertReady: async () => {
      throw new Error("Not ready");
    },
    registerRoutes: async () => {
      registered = true;
    }
  });

  await assert.rejects(() => guard.start({}));
  assert.equal(registered, false);
});

test("rejects repeated startup", async () => {
  const guard = new Stage17ServerStartupGuard({
    assertReady: async () => {},
    registerRoutes: async () => ({})
  });

  await guard.start({});

  await assert.rejects(() => guard.start({}));
});
