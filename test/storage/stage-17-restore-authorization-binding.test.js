import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreAuthorizationBinding
} from "../../src/storage/stage-17-restore-authorization-binding.js";

test("requests database restore authorization", async () => {
  let received;

  const binding = new Stage17RestoreAuthorizationBinding({
    authorizationLifecycle: {
      authorize: async (request) => {
        received = request;

        return {
          authorizationId: "authorization-1",
          consumed: true
        };
      }
    }
  });

  await binding.authorize({
    principal: {
      principalId: "user-1",
      projectId: "project-1"
    },
    restoreInput: {
      destinationPath: "/data/database.sqlite"
    }
  });

  assert.equal(received.action, "database:restore");
  assert.equal(received.principalId, "user-1");
  assert.equal(received.projectId, "project-1");
});

test("rejects incomplete trusted context", async () => {
  const binding = new Stage17RestoreAuthorizationBinding({
    authorizationLifecycle: {
      authorize: async () => ({ consumed: true })
    }
  });

  await assert.rejects(() =>
    binding.authorize({
      principal: {},
      restoreInput: {}
    })
  );
});

test("rejects missing destination", async () => {
  const binding = new Stage17RestoreAuthorizationBinding({
    authorizationLifecycle: {
      authorize: async () => ({ consumed: true })
    }
  });

  await assert.rejects(() =>
    binding.authorize({
      principal: {
        principalId: "user-1",
        projectId: "project-1"
      },
      restoreInput: {}
    })
  );
});
