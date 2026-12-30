/*
 * BALABASE AUTHORIZATION FAIL-CLOSED TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "../../src/storage/database-restore-recovery-authorization-lifecycle.js";

function createLifecycle(overrides = {}) {
  const decision = {
    authorized: true,
    authorizationId: "failure-test-1",
    principalId: "operator-1",
    action: "database.restore",
    resourceId: "database-1",
    operatorReference: "change-500",
    issuedAt: Date.now() - 1000,
    expiresAt: Date.now() + 60000
  };

  return new DatabaseRestoreRecoveryAuthorizationLifecycle({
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
    },

    ...overrides
  });
}

const request = {
  principalId: "operator-1",
  action: "database.restore",
  resourceId: "database-1",
  operatorReference: "change-500"
};

test("rejects failed authorization verification", async () => {
  const lifecycle = createLifecycle({
    authorizationVerifier: {
      verify() {
        return {
          authorized: false,
          reasons: ["scope-mismatch"]
        };
      }
    }
  });

  await assert.rejects(
    lifecycle.authorize(request),
    /verification failed/
  );
});

test("rejects revocation storage failures", async () => {
  const lifecycle = createLifecycle({
    revocationStore: {
      async assertNotRevoked() {
        throw new Error("Revocation storage unavailable");
      }
    }
  });

  await assert.rejects(
    lifecycle.authorize(request),
    /Revocation storage unavailable/
  );
});

test("rejects replay storage failures", async () => {
  const lifecycle = createLifecycle({
    replayStore: {
      async claim() {
        throw new Error("Replay storage unavailable");
      }
    }
  });

  await assert.rejects(
    lifecycle.authorize(request),
    /Replay storage unavailable/
  );
});

test("rejects audit recording failures", async () => {
  const lifecycle = createLifecycle({
    auditRecorder: {
      async record() {
        throw new Error("Audit storage unavailable");
      }
    }
  });

  await assert.rejects(
    lifecycle.authorize(request),
    /Audit storage unavailable/
  );
});

test("rejects expired authorization decisions", async () => {
  const lifecycle = createLifecycle({
    clock: () => Date.now() + 120000
  });

  await assert.rejects(
    lifecycle.authorize(request),
    /expired/
  );
});
