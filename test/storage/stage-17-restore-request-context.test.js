import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreRequestContext
} from "../../src/storage/stage-17-restore-request-context.js";

test("creates restore context from trusted identity", async () => {
  const factory = new Stage17RestoreRequestContext({
    principalResolver: {
      resolve: async () => ({
        principalId: "user-1",
        projectId: "project-1"
      })
    },
    clock: () => 1000
  });

  const context = await factory.create(
    { requestId: "request-1" },
    {
      backupPath: "/backups/backup.sqlite",
      destinationPath: "/data/database.sqlite",
      offlineConfirmed: true
    }
  );

  assert.equal(context.principal.principalId, "user-1");
  assert.equal(context.createdAt, 1000);
  assert.equal(context.restoreInput.offlineConfirmed, true);
});

test("rejects invalid clock result", async () => {
  const factory = new Stage17RestoreRequestContext({
    principalResolver: {
      resolve: async () => ({
        principalId: "user-1",
        projectId: "project-1"
      })
    },
    clock: () => NaN
  });

  await assert.rejects(() => factory.create({}, {}));
});

test("does not copy client principal identity", async () => {
  const factory = new Stage17RestoreRequestContext({
    principalResolver: {
      resolve: async () => ({
        principalId: "trusted-user",
        projectId: "trusted-project"
      })
    },
    clock: () => 1000
  });

  const context = await factory.create(
    {
      body: {
        principalId: "untrusted-user"
      }
    },
    {}
  );

  assert.equal(context.principal.principalId, "trusted-user");
});
