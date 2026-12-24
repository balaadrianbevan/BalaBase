import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreAuthorizationResultValidator
} from "../../src/storage/stage-17-restore-authorization-result-validator.js";

test("accepts consumed authorization for expected identity", () => {
  const validator =
    new Stage17RestoreAuthorizationResultValidator();

  const result = validator.validate(
    {
      authorizationId: "auth-1",
      consumed: true,
      principalId: "user-1",
      projectId: "project-1",
      action: "database:restore"
    },
    {
      principalId: "user-1",
      projectId: "project-1",
      action: "database:restore"
    }
  );

  assert.equal(result.authorizationId, "auth-1");
  assert.equal(result.consumed, true);
});

test("rejects unconsumed authorization", () => {
  const validator =
    new Stage17RestoreAuthorizationResultValidator();

  assert.throws(() =>
    validator.validate({
      authorizationId: "auth-1",
      consumed: false
    })
  );
});

test("rejects project mismatch", () => {
  const validator =
    new Stage17RestoreAuthorizationResultValidator();

  assert.throws(() =>
    validator.validate(
      {
        authorizationId: "auth-1",
        consumed: true,
        projectId: "project-other"
      },
      { projectId: "project-1" }
    )
  );
});
