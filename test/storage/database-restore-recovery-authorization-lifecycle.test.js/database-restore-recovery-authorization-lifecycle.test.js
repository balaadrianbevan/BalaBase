/*
 * BALABASE AUTHORIZATION LIFECYCLE TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "../../src/storage/database-restore-recovery-authorization-lifecycle.js";

function createFixture(overrides = {}) {
  const events = [];

  const decision = {
    authorized: true,
    authorizationId: "authorization-1",
    principalId: "operator-1",
    action: "database.restore",
    resourceId: "database-1",
    operatorReference: "change-100",
    issuedAt: 1000,
    expiresAt: 900000
  };

  const dependencies = {
    providerAdapter: {
      async authorize(request) {
        events.push(["provider", request]);
        return decision;
      }
    },

    authorizationVerifier: {
      verify(value, expected) {
        events.push(["verify", value, expected]);

        return {
          authorized: true,
          reasons: []
        };
      }
    },

    revocationStore: {
      async assertNotRevoked(id) {
        events.push(["revocation-check", id]);
        return true;
      },

      async revoke(id, evidence) {
        events.push(["revoke", id, evidence]);

        return {
          authorizationId: id,
          revoked: true
        };
      }
    },

    replayStore: {
      async claim(id, options) {
        events.push(["replay-claim", id, options]);

        return {
          claimed: true,
          authorizationId: id
        };
      }
    },

    auditRecorder: {
      async record(record) {
        events.push(["audit", record]);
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

    clock: () => 2000,

    ...overrides
  };

  return {
    lifecycle:
      new DatabaseRestoreRecoveryAuthorizationLifecycle(
        dependencies
      ),
    events,
    decision
  };
}

const request = {
  principalId: "operator-1",
  action: "database.restore",
  resourceId: "database-1",
  operatorReference: "change-100"
};

test("consumes a verified authorization", async () => {
  const { lifecycle, events } = createFixture();

  const result = await lifecycle.authorize(request);

  assert.equal(result.authorized, true);
  assert.equal(result.consumed, true);
  assert.equal(result.authorizationId, "authorization-1");
});

test("checks revocation before and after replay claim", async () => {
  const { lifecycle, events } = createFixture();

  await lifecycle.authorize(request);

  const checks = events.filter(
    event => event[0] === "revocation-check"
  );

  assert.equal(checks.length, 2);
});

test("claims replay protection before recording success", async () => {
  const { lifecycle, events } = createFixture();

  await lifecycle.authorize(request);

  const replayIndex = events.findIndex(
    event => event[0] === "replay-claim"
  );

  const auditIndex = events.findIndex(
    event =>
      event[0] === "audit" &&
      event[1].event === "authorization-consumed"
  );

  assert.ok(replayIndex >= 0);
  assert.ok(auditIndex > replayIndex);
});

test("records authorization consumption evidence", async () => {
  const { lifecycle, events } = createFixture();

  await lifecycle.authorize(request);

  const audit = events.find(
    event =>
      event[0] === "audit" &&
      event[1].event === "authorization-consumed"
  );

  assert.ok(audit);
  assert.equal(audit[1].principalId, "operator-1");
  assert.equal(audit[1].resourceId, "database-1");
});
