import test from "node:test";
import assert from "node:assert/strict";

import {
  TrustedIdentityResolver
} from "../../../src/storage/restore-server-bridge/trusted-identity-resolver.js";

function createResolver(overrides = {}) {
  return new TrustedIdentityResolver({
    authenticate: async () => ({
      principalId: "user-1",
      securityContext: Object.freeze({ trusted: true })
    }),
    authorizeProject: async () => true,
    resolveResourceId: async () => "database-1",
    ...overrides
  });
}

test("resolves an authenticated project identity", async () => {
  const resolver = createResolver();

  const result = await resolver.resolve(
    {},
    "project-1"
  );

  assert.equal(result.principalId, "user-1");
  assert.equal(result.projectId, "project-1");
  assert.equal(result.resourceId, "database-1");
  assert.equal(result.securityContext.trusted, true);
  assert.match(result.operatorReference, /^restore-http:/);
});

test("rejects missing authenticated identity", async () => {
  const resolver = createResolver({
    authenticate: async () => null
  });

  await assert.rejects(
    resolver.resolve({}, "project-1"),
    /Authenticated trusted identity/
  );
});

test("rejects denied project authorization", async () => {
  const resolver = createResolver({
    authorizeProject: async () => false
  });

  await assert.rejects(
    resolver.resolve({}, "project-1"),
    /permission denied/
  );
});

test("rejects unresolved database resource", async () => {
  const resolver = createResolver({
    resolveResourceId: async () => null
  });

  await assert.rejects(
    resolver.resolve({}, "project-1"),
    /resource could not be resolved/
  );
});
