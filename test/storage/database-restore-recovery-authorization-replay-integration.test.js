/*
 * BALABASE AUTHORIZATION REPLAY INTEGRATION TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "../../src/storage/database-restore-recovery-authorization-lifecycle.js";

function fixture() {
  const claimed = new Set();

  const decision = {
    authorized: true,
    authorizationId: "single-use-1",
    principalId: "operator-1",
    action: "database.restore",
    resourceId: "database-1",
    operatorReference: "change-300",
    issuedAt: Date.now() - 1000,
    expiresAt: Date.now() + 60000
  };

  const lifecycle =
    new DatabaseRestoreRecoveryAuthorizationLifecycle({
      providerAdapter: {
        async authorize() {
          return decision;
        }
      },

      authorizationVerifier: {
        verify() {
          return {
            authorized: true,
            reasons: []
          };
        }
      },

      revocationStore: {
        async assertNotRevoked() {
          return true;
        }
      },

      replayStore: {
        async claim(id) {
          if (claimed.has(id)) {
            throw new Error("Authorization replay detected");
          }

          claimed.add(id);

          return {
            claimed: true,
            authorizationId: id
          };
        }
      },

      auditRecorder: {
        async record() {
          return true;
        }
      },

      requestValidator: {
        validate() {
          return {
            valid: true,
            reasons: []
          };
        }
      }
    });

  return {
    lifecycle,
    claimed
  };
}

const request = {
  principalId: "operator-1",
  action: "database.restore",
  resourceId: "database-1",
  operatorReference: "change-300"
};

test("allows the first authorization consumption", async () => {
  const { lifecycle } = fixture();

  const result = await lifecycle.authorize(request);

  assert.equal(result.consumed, true);
});

test("rejects reuse of an authorization ID", async () => {
  const { lifecycle } = fixture();

  await lifecycle.authorize(request);

  await assert.rejects(
    lifecycle.authorize(request),
    /replay/
  );
});
