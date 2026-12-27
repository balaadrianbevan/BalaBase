/*
 * BALABASE RESOURCE SCOPE VALIDATOR TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryResourceScopeValidator
} from "../../src/storage/database-restore-recovery-resource-scope-validator.js";

test("scope validator accepts matching resource and project", () => {
  const validator =
    new DatabaseRestoreRecoveryResourceScopeValidator();

  const result = validator.validate(
    {
      resourceId: "database-1",
      projectId: "project-1"
    },
    {
      resourceId: "database-1",
      projectId: "project-1"
    }
  );

  assert.equal(result.valid, true);
});

test("scope validator rejects a resource mismatch", () => {
  const validator =
    new DatabaseRestoreRecoveryResourceScopeValidator();

  const result = validator.validate(
    { resourceId: "database-a" },
    { resourceId: "database-b" }
  );

  assert.equal(result.valid, false);
  assert.equal(result.reason, "resource-scope-mismatch");
});

test("scope validator rejects a project mismatch", () => {
  const validator =
    new DatabaseRestoreRecoveryResourceScopeValidator();

  const result = validator.validate(
    {
      resourceId: "database-1",
      projectId: "project-a"
    },
    {
      resourceId: "database-1",
      projectId: "project-b"
    }
  );

  assert.equal(result.valid, false);
  assert.equal(result.reason, "project-scope-mismatch");
});

test("scope validator rejects missing decision", () => {
  const validator =
    new DatabaseRestoreRecoveryResourceScopeValidator();

  assert.equal(
    validator.validate(null, {
      resourceId: "database-1"
    }).valid,
    false
  );
});
