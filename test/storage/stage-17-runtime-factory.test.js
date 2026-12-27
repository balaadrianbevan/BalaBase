import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RuntimeFactory
} from "../../src/storage/stage-17-runtime-factory.js";

test("creates complete Stage 17 runtime", async () => {
  const runtime = Stage17RuntimeFactory.create({
    resolveTrustedIdentity: async () => ({
      principalId: "user-1",
      projectId: "project-1"
    }),

    authorizationLifecycle: {
      authorize: async () => ({
        authorizationId: "authorization-1",
        consumed: true
      })
    },

    restoreCoordinator: {
      restore: async () => ({
        restored: true
      })
    }
  });

  const readiness = await runtime.readiness.check();

  assert.equal(readiness.ready, true);
  assert.equal(typeof runtime.routeHandler.handle, "function");
  assert.equal(typeof runtime.lifecycle.close, "function");
});

test("rejects missing authorization lifecycle", () => {
  assert.throws(() =>
    Stage17RuntimeFactory.create({
      resolveTrustedIdentity: async () => ({
        principalId: "user-1",
        projectId: "project-1"
      }),
      restoreCoordinator: {
        restore: async () => ({})
      }
    })
  );
});

test("rejects missing restore coordinator", () => {
  assert.throws(() =>
    Stage17RuntimeFactory.create({
      resolveTrustedIdentity: async () => ({
        principalId: "user-1",
        projectId: "project-1"
      }),
      authorizationLifecycle: {
        authorize: async () => ({ consumed: true })
      }
    })
  );
});
