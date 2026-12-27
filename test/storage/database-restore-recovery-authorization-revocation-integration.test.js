/*
 * BALABASE AUTHORIZATION REVOCATION INTEGRATION TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "../../src/storage/database-restore-recovery-authorization-lifecycle.js";

function fixture() {
  const revoked = new Set();

  const decision = {
    authorized: true,
    authorizationId: "revocable-1",
    principalId: "operator-1",
    action: "database.restore",
    resourceId: "database-1",
    operatorReference: "change-200",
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
          // The lifecycle contract requires strict boolean verification.
          return true;
        }
      },

      revocationStore: {
        async revoke(id) {
          revoked.add(id);

          return {
            authorizationId: id,
            revoked: true
          };
        },

        async assertNotRevoked(id) {
          if (revoked.has(id)) {
            throw new Error("Authorization has been revoked");
          }

          return true;
        }
      },

      replayStore: {
        async claim() {
          return { claimed: true };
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
    revoked,
    decision
  };
}

test("revokes an authorization through the lifecycle", async () => {
  const { lifecycle, revoked } = fixture();

  await lifecycle.revoke("revocable-1", {
    operatorReference: "change-201",
    reason: "Access withdrawn"
  });

  assert.equal(revoked.has("revocable-1"), true);
});

test("rejects a revoked authorization", async () => {
  const { lifecycle } = fixture();

  await lifecycle.revoke("revocable-1", {
    operatorReference: "change-202"
  });

  await assert.rejects(
    lifecycle.authorize({
      principalId: "operator-1",
      action: "database.restore",
      resourceId: "database-1",
      operatorReference: "change-203"
    }),
    /revoked/
  );
});
