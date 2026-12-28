import test from "node:test";
import assert from "node:assert/strict";

import {
  AuthorizationRuntimeBridge
} from "../../../src/storage/stage-17-runtime/authorization-runtime-bridge.js";

test("rejects untrusted authorization context", async () => {
  const bridge = new AuthorizationRuntimeBridge({
    authorizationLifecycle: {
      authorize: async () => ({
        authorizationId: "auth-1",
        consumed: true
      })
    }
  });

  await assert.rejects(
    bridge.authorize({
      principalId: "user-1",
      projectId: "project-1",
      action: "database.restore",
      operatorReference: "restore-test",
      securityContext: Object.freeze({ trusted: true }),
      resourceId: "database-1"
    }),
    /Untrusted authorization context/
  );
});

test("accepts a consumed authorization decision", async () => {
  const bridge = new AuthorizationRuntimeBridge({
    authorizationLifecycle: {
      authorize: async () => ({
        authorizationId: "auth-1",
        consumed: true
      })
    }
  });

  const result = await bridge.authorize({
    source: "trusted-server-context",
    securityContext: Object.freeze({ trusted: true }),
    principalId: "user-1",
    projectId: "project-1",
    action: "database.restore",
      operatorReference: "restore-test",
      securityContext: Object.freeze({ trusted: true }),
    resourceId: "database-1"
  });

  assert.equal(result.authorizationId, "auth-1");
  assert.equal(result.consumed, true);
});
