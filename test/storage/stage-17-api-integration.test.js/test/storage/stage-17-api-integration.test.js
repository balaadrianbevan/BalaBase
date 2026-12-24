import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17ApiIntegration
} from "../../src/storage/stage-17-api-integration.js";

test("creates complete API integration", () => {
  const integration = Stage17ApiIntegration.create({
    getTrustedIdentity: async () => ({
      principalId: "user-1",
      projectId: "project-1"
    }),

    checkPermission: async () => true,

    authenticationMiddleware: () => {},

    runtime: {
      routeHandler: {
        handle: async () => ({
          status: 200,
          body: { success: true }
        })
      },

      readiness: {
        check: async () => ({
          ready: true,
          checks: {},
          failed: []
        })
      }
    }
  });

  assert.ok(integration.identityProvider);
  assert.ok(integration.permissionGuard);
  assert.ok(integration.controller);
  assert.ok(integration.registrar);
  assert.ok(integration.healthEndpoint);
});

test("rejects missing trusted identity provider", () => {
  assert.throws(() =>
    Stage17ApiIntegration.create({
      checkPermission: async () => true,
      authenticationMiddleware: () => {},
      runtime: {
        routeHandler: { handle: async () => ({}) },
        readiness: { check: async () => ({ ready: true }) }
      }
    })
  );
});

test("rejects missing runtime readiness", () => {
  assert.throws(() =>
    Stage17ApiIntegration.create({
      getTrustedIdentity: async () => ({
        principalId: "user-1",
        projectId: "project-1"
      }),
      checkPermission: async () => true,
      authenticationMiddleware: () => {},
      runtime: {
        routeHandler: { handle: async () => ({}) }
      }
    })
  );
});
