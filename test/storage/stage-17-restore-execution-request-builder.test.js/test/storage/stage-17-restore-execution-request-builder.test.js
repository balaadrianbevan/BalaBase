import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreExecutionRequestBuilder
} from "../../src/storage/stage-17-restore-execution-request-builder.js";

test("builds execution request from trusted context", () => {
  const builder = new Stage17RestoreExecutionRequestBuilder({
    authorizationValidator: {
      validate: (authorization, expected) => {
        assert.equal(expected.principalId, "user-1");
        assert.equal(expected.projectId, "project-1");

        return {
          authorizationId: authorization.authorizationId
        };
      }
    }
  });

  const result = builder.build(
    {
      principal: {
        principalId: "user-1",
        projectId: "project-1"
      },
      restoreInput: {
        backupPath: "/backups/a.sqlite",
        destinationPath: "/data/a.sqlite",
        offlineConfirmed: true
      }
    },
    {
      authorizationId: "auth-1",
      consumed: true
    }
  );

  assert.equal(result.principalId, "user-1");
  assert.equal(result.authorizationId, "auth-1");
  assert.equal(result.offlineConfirmed, true);
});

test("rejects missing trusted context", () => {
  const builder = new Stage17RestoreExecutionRequestBuilder({
    authorizationValidator: {
      validate: () => ({ authorizationId: "auth-1" })
    }
  });

  assert.throws(() =>
    builder.build({}, {})
  );
});

test("rejects invalid authorization", () => {
  const builder = new Stage17RestoreExecutionRequestBuilder({
    authorizationValidator: {
      validate: () => {
        throw new Error("Authorization rejected");
      }
    }
  });

  assert.throws(() =>
    builder.build(
      {
        principal: {
          principalId: "user-1",
          projectId: "project-1"
        },
        restoreInput: {
          backupPath: "/backups/a.sqlite",
          destinationPath: "/data/a.sqlite"
        }
      },
      {}
    )
  );
});
