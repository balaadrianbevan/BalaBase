import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreStartupController
} from "../../../src/storage/restore-server-bridge/restore-startup-controller.js";

import {
  RestoreShutdownController
} from "../../../src/storage/restore-server-bridge/restore-shutdown-controller.js";

import {
  RestoreServerRegistration
} from "../../../src/storage/restore-server-bridge/restore-server-registration.js";

test("starts only after healthy runtime verification", async () => {
  let started = false;

  const controller = new RestoreStartupController({
    start: async () => {
      started = true;
    },
    health: async () => ({
      healthy: true
    })
  });

  assert.equal(await controller.start(), true);
  assert.equal(controller.isReady(), true);
  assert.equal(started, true);
});

test("does not become ready when health verification fails", async () => {
  const controller = new RestoreStartupController({
    start: async () => {},
    health: async () => ({
      healthy: false
    })
  });

  await assert.rejects(
    controller.start(),
    /health verification failed/
  );

  assert.equal(controller.isReady(), false);
});

test("closes the runtime once", async () => {
  let closeCount = 0;

  const controller = new RestoreShutdownController({
    close: async () => {
      closeCount += 1;
    }
  });

  await controller.close();
  await controller.close();

  assert.equal(closeCount, 1);
});

test("registers and unregisters restore dispatch", async () => {
  let calls = 0;

  const registration = new RestoreServerRegistration({
    handle: async () => {
      calls += 1;
      return true;
    }
  });

  assert.equal(
    await registration.handle({}, {}),
    false
  );

  registration.register();

  assert.equal(
    await registration.handle({}, {}),
    true
  );

  registration.unregister();

  assert.equal(
    await registration.handle({}, {}),
    false
  );

  assert.equal(calls, 1);
});
