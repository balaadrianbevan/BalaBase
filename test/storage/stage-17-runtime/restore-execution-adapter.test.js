import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreExecutionAdapter
} from "../../../src/storage/stage-17-runtime/restore-execution-adapter.js";

test("passes only a consumed authorization decision to the coordinator", async () => {
  let received;
  const adapter = new RestoreExecutionAdapter({
    restoreCoordinator: {
      restore: async input => {
        received = input;
        return { success: true };
      }
    }
  });

  const request = { snapshotId: "snapshot-1" };
  const authorization = {
    authorizationId: "authorization-1",
    principalId: "user-1",
    projectId: "project-1",
    action: "database.restore",
    resourceId: "file-metadata:snapshot-1",
    consumed: true
  };

  const result = await adapter.execute(request, authorization);

  assert.deepEqual(result, { success: true });
  assert.equal(received.request, request);
  assert.equal(received.authorization.consumed, true);
  assert.equal(received.authorization.authorizationId, "authorization-1");
});

test("rejects unconsumed authorization before coordinator invocation", async () => {
  let called = false;
  const adapter = new RestoreExecutionAdapter({
    restoreCoordinator: {
      restore: async () => {
        called = true;
        return true;
      }
    }
  });

  await assert.rejects(
    adapter.execute({}, {
      authorizationId: "authorization-1",
      principalId: "user-1",
      projectId: "project-1",
      consumed: false
    }),
    /consumed authorization/
  );
  assert.equal(called, false);
});
