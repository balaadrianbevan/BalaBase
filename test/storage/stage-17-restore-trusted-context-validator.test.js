import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreTrustedContextValidator
} from "../../src/storage/stage-17-restore-trusted-context-validator.js";

test("accepts complete trusted identity", () => {
  const validator = new Stage17RestoreTrustedContextValidator();

  const result = validator.validate({
    principalId: "user-1",
    projectId: "project-1",
    operatorReference: "operator-1"
  });

  assert.equal(result.principalId, "user-1");
  assert.equal(result.projectId, "project-1");
});

test("rejects missing principal", () => {
  const validator = new Stage17RestoreTrustedContextValidator();

  assert.throws(() =>
    validator.validate({
      projectId: "project-1"
    })
  );
});

test("rejects missing project", () => {
  const validator = new Stage17RestoreTrustedContextValidator();

  assert.throws(() =>
    validator.validate({
      principalId: "user-1"
    })
  );
});
