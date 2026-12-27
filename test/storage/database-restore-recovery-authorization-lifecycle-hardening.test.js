
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "../../src/storage/database-restore-recovery-authorization-lifecycle.js";

function createLifecycle(overrides = {}) {
  const events = [];

  const lifecycle =
    new DatabaseRestoreRecoveryAuthorizationLifecycle({
      clock: () => 1000,

      requestValidator: {
        validate(request) {
          if (!request.principalId || !request.action ||
              !request.resourceId || !request.operatorReference) {
            return {
              valid: false,
              reasons: ["required-field-missing"]
            };
          }

          return {
            valid: true,
            reasons: []
          };
        }
      },

      providerAdapter: {
        async authorize(request) {
          return {
            authorized: true,
            authorizationId: "auth-1",
            principalId: request.principalId,
            action: request.action,
            resourceId: request.resourceId,
            operatorReference: request.operatorReference,
            issuedAt: 900,
            expiresAt: 5000
          };
        }
      },

      authorizationVerifier: {
        async verify() {
          return true;
        }
      },

      revocationStore: {
        async assertNotRevoked() {
          events.push("revocation-check");
        },
        async revoke() {}
      },

      replayStore: {
        async claim() {
          events.push("replay-claim");
          return { authorizationId: "auth-1" };
        }
      },

      auditRecorder: {
        async record(event) {
          events.push(event.eventType);
        }
      },

      ...overrides
    });

  return { lifecycle, events };
}

test("awaits verification before consuming authorization", async () => {
  let verified = false;

  const { lifecycle } = createLifecycle({
    authorizationVerifier: {
      async verify() {
        await Promise.resolve();
        verified = true;
        return true;
      }
    },
    replayStore: {
      async claim() {
        assert.equal(verified, true);
        return true;
      }
    }
  });

  const result = await lifecycle.authorize({
    principalId: "user-1",
    action: "database.restore",
    resourceId: "database-1",
    projectId: "project-1",
    operatorReference: "operator-1"
  });

  assert.equal(result.consumed, true);
});

test("fails closed when authorization verification fails", async () => {
  const { lifecycle } = createLifecycle({
    authorizationVerifier: {
      async verify() {
        return false;
      }
    }
  });

  await assert.rejects(
    lifecycle.authorize({
      principalId: "user-1",
      action: "database.restore",
      resourceId: "database-1",
      operatorReference: "operator-1"
    }),
    /verification failed/
  );
});

test("fails closed when audit recording fails", async () => {
  const { lifecycle } = createLifecycle({
    auditRecorder: {
      async record() {
        throw new Error("Audit unavailable");
      }
    }
  });

  await assert.rejects(
    lifecycle.authorize({
      principalId: "user-1",
      action: "database.restore",
      resourceId: "database-1",
      operatorReference: "operator-1"
    }),
    /Audit unavailable/
  );
});
