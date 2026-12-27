/*
 * BALABASE AUTHORIZATION LIFECYCLE TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "../../src/storage/database-restore-recovery-authorization-lifecycle.js";

function createLifecycle(options = {}) {
  const auditEvents = [];
  const providerRequests = [];
  const claims = new Set();
  const revoked = new Set();

  const decision = {
    authorized: true,
    authorizationId: "authorization-1",
    principalId: "user-1",
    action: "database.restore",
    resourceId: "database-1",
    projectId: "project-1",
    operatorReference: "maintenance-1",
    issuedAt: 1000,
    expiresAt: 5000
  };

  const lifecycle =
    new DatabaseRestoreRecoveryAuthorizationLifecycle({
      providerAdapter: {
        authorize: async request => {
          providerRequests.push(request);
          return decision;
        }
      },

      authorizationVerifier: {
        verify: async () => options.verified !== false
      },

      revocationStore: {
        assertNotRevoked: async id => {
          if (revoked.has(id) || options.revoked) {
            throw new Error("Authorization has been revoked.");
          }
          return true;
        },
        revoke: async (id, record) => {
          revoked.add(id);
          return { authorizationId: id, ...record };
        }
      },

      replayStore: {
        claim: async id => {
          if (claims.has(id) || options.replayed) {
            throw new Error("Authorization replay detected.");
          }
          claims.add(id);
          return { authorizationId: id };
        }
      },

      auditRecorder: {
        record: async event => {
          auditEvents.push(event);
        }
      },

      requestValidator: {
        validate: () => ({
          valid: options.validRequest !== false
        })
      },

      clock: () => 2000
    });

  return {
    lifecycle,
    auditEvents,
    providerRequests,
    decision,
    revoked
  };
}

const request = {
  principalId: "user-1",
  action: "database.restore",
  resourceId: "database-1",
  projectId: "project-1",
  operatorReference: "maintenance-1",
  securityContext: Object.freeze({ trusted: true })
};

test("lifecycle consumes a verified authorization", async () => {
  const { lifecycle, auditEvents, providerRequests } = createLifecycle();

  const result = await lifecycle.authorize(request);

  assert.equal(result.authorized, true);
  assert.equal(result.consumed, true);
  assert.equal(providerRequests[0].securityContext, request.securityContext);

  assert.ok(
    auditEvents.some(
      event => event.eventType === "restore.authorization.consumed"
    )
  );
});

test("lifecycle rejects invalid requests", async () => {
  const { lifecycle } = createLifecycle({
    validRequest: false
  });

  await assert.rejects(
    () => lifecycle.authorize(request),
    /request validation failed/
  );
});

test("lifecycle rejects failed authorization verification", async () => {
  const { lifecycle } = createLifecycle({
    verified: false
  });

  await assert.rejects(
    () => lifecycle.authorize(request),
    /verification failed/
  );
});

test("lifecycle rejects replayed authorization", async () => {
  const { lifecycle } = createLifecycle({
    replayed: true
  });

  await assert.rejects(
    () => lifecycle.authorize(request),
    /replay detected/
  );
});

test("lifecycle revokes an authorization", async () => {
  const { lifecycle, revoked } = createLifecycle();

  const result = await lifecycle.revoke(
    "authorization-1",
    {
      operatorReference: "security-review",
      reason: "No longer required"
    }
  );

  assert.equal(result.revoked, true);
  assert.equal(revoked.has("authorization-1"), true);
});
