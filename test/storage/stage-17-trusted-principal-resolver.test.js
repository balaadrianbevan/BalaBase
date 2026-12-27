import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17TrustedPrincipalResolver
} from "../../src/storage/stage-17-trusted-principal-resolver.js";

test("resolves trusted principal identity", async () => {
  const resolver = new Stage17TrustedPrincipalResolver({
    resolve: async () => ({
      principalId: "user-1",
      projectId: "project-1"
    })
  });

  const result = await resolver.resolve({});

  assert.equal(result.principalId, "user-1");
  assert.equal(result.projectId, "project-1");
});

test("rejects missing trusted identity", async () => {
  const resolver = new Stage17TrustedPrincipalResolver({
    resolve: async () => null
  });

  await assert.rejects(() => resolver.resolve({}));
});

test("rejects missing project context", async () => {
  const resolver = new Stage17TrustedPrincipalResolver({
    resolve: async () => ({
      principalId: "user-1"
    })
  });

  await assert.rejects(() => resolver.resolve({}));
});

test("does not accept client-supplied identity as authority", async () => {
  const resolver = new Stage17TrustedPrincipalResolver({
    resolve: async () => ({
      principalId: "trusted-user",
      projectId: "trusted-project"
    })
  });

  const result = await resolver.resolve({
    body: {
      principalId: "attacker",
      projectId: "other-project"
    }
  });

  assert.equal(result.principalId, "trusted-user");
  assert.equal(result.projectId, "trusted-project");
});
