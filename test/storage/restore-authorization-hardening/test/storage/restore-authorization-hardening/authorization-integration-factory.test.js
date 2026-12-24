import test from "node:test";
import assert from "node:assert/strict";
import { AuthorizationIntegrationFactory } from "../../../src/storage/restore-authorization-hardening/authorization-integration-factory.js";

function createDependencies() {
  const revocationData = new Map();

  return {
    provider: {
      authorize: async () => ({ authorized: true }),
      verify: async () => true
    },
    revocationStorage: {
      get: async key => revocationData.get(key) ?? null,
      put: async (key, value) => revocationData.set(key, value)
    },
    replayStorage: {
      putIfAbsent: async () => true
    },
    auditStorage: {
      append: async event => event
    },
    revocationStore: {
      isRevoked: async () => false,
      assertNotRevoked: async () => true
    },
    replayStore: {
      claim: async () => ({ claimed: true })
    },
    auditRecorder: {
      record: async event => event
    }
  };
}

test("creates the authorization integration", () => {
  const integration = AuthorizationIntegrationFactory.create(
    createDependencies()
  );

  assert.ok(integration.authorizationService);
  assert.ok(integration.executionGate);
  assert.ok(integration.healthProbe);
  assert.ok(integration.lifecycle);
});

test("rejects missing persistent storage", () => {
  assert.throws(() =>
    AuthorizationIntegrationFactory.create({})
  );
});
