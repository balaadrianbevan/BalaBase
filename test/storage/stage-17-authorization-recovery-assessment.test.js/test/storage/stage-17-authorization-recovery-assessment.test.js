/*
 * BALABASE STAGE 17 RECOVERY ASSESSMENT TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthorizationRecoveryAssessor
} from "../../src/storage/stage-17-authorization-recovery-assessor.js";

import {
  Stage17RestoreResultValidator
} from "../../src/storage/stage-17-restore-result-validator.js";

test("recovery assessor reports no incomplete operations", async () => {
  const assessor = new Stage17AuthorizationRecoveryAssessor({
    journal: {
      getIncompleteOperations: async () => []
    }
  });

  const result = await assessor.assess();

  assert.equal(result.healthy, true);
  assert.equal(result.incompleteCount, 0);
  assert.equal(result.automaticRecoveryPerformed, false);
});

test("recovery assessor flags interrupted operations", async () => {
  const assessor = new Stage17AuthorizationRecoveryAssessor({
    journal: {
      getIncompleteOperations: async () => [{
        operationId: "operation-1",
        authorizationId: "auth-1",
        destinationPath: "/tmp/database.sqlite"
      }]
    }
  });

  const result = await assessor.assess();

  assert.equal(result.healthy, false);
  assert.equal(result.incompleteCount, 1);
  assert.equal(
    result.operations[0].status,
    "requires_manual_reconciliation"
  );
  assert.equal(
    result.operations[0].automaticExecutionAllowed,
    false
  );
});

test("restore result validator accepts verified result", () => {
  const validator = new Stage17RestoreResultValidator();

  const result = validator.validate({
    success: true,
    restoredPath: "/tmp/database.sqlite",
    sha256: "a".repeat(64),
    size: 1024,
    integrityCheck: true,
    directorySynced: true,
    restoredAt: 1000
  });

  assert.equal(result.success, true);
  assert.equal(result.size, 1024);
});

test("restore result validator rejects missing integrity confirmation", () => {
  const validator = new Stage17RestoreResultValidator();

  assert.throws(
    () => validator.validate({
      success: true,
      restoredPath: "/tmp/database.sqlite",
      sha256: "a".repeat(64),
      size: 1024,
      integrityCheck: false
    }),
    /integrity was not confirmed/
  );
});

test("restore result validator rejects invalid hash", () => {
  const validator = new Stage17RestoreResultValidator();

  assert.throws(
    () => validator.validate({
      success: true,
      restoredPath: "/tmp/database.sqlite",
      sha256: "invalid",
      size: 1024,
      integrityCheck: true
    }),
    /SHA-256 is invalid/
  );
});
