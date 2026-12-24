import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthenticatedIdentityProvider
} from "../../src/storage/stage-17-authenticated-identity-provider.js";

test("resolves identity from trusted authentication provider", async () => {
  const provider = new Stage17AuthenticatedIdentityProvider({
    getTrustedIdentity: async () => ({
      principalId: "user-1",
      projectId: "project-1"
    })
  });

  const identity = await provider.resolve({});

  assert.equal(identity.principalId, "user-1");
  assert.equal(identity.projectId, "project-1");
});

test("rejects missing authenticated identity", async () => {
  const provider = new Stage17AuthenticatedIdentityProvider({
    getTrustedIdentity: async () => null
  });

  await assert.rejects(() => provider.resolve({}));
});

test("rejects incomplete identity", async () => {
  const provider = new Stage17AuthenticatedIdentityProvider({
    getTrustedIdentity: async () => ({
      principalId: "user-1"
    })
  });

  await assert.rejects(() => provider.resolve({}));
});

test("does not trust request body identity fields", async () => {
  const provider = new Stage17AuthenticatedIdentityProvider({
    getTrustedIdentity: async () => ({
      principalId: "trusted-user",
      projectId: "trusted-project"
    })
  });

  const identity = await provider.resolve({
    body: {
      principalId: "untrusted-user",
      projectId: "untrusted-project"
    }
  });

  assert.equal(identity.principalId, "trusted-user");
  assert.equal(identity.projectId, "trusted-project");
});
