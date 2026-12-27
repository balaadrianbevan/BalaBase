/*
 * BALABASE STAGE 17 AUTHORIZATION VALIDATION TESTS
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17TrustedContextValidator
} from "../../src/storage/stage-17-trusted-context-validator.js";

import {
  Stage17ResourceScopeValidator
} from "../../src/storage/stage-17-resource-scope-validator.js";

import {
  Stage17RestoreRequestValidator
} from "../../src/storage/stage-17-restore-request-validator.js";

import {
  Stage17AuthorizationDecisionValidator
} from "../../src/storage/stage-17-authorization-decision-validator.js";

test("trusted context accepts valid trusted identity", () => {
  const validator = new Stage17TrustedContextValidator();

  const result = validator.validate({
    trusted: true,
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(result.userId, "user-1");
  assert.equal(result.projectId, "project-1");
  assert.equal(Object.isFrozen(result), true);
});

test("trusted context rejects untrusted identity", () => {
  const validator = new Stage17TrustedContextValidator();

  assert.throws(
    () => validator.validate({
      trusted: false,
      userId: "user-1",
      projectId: "project-1"
    }),
    /Untrusted/
  );
});

test("scope validator rejects unsupported actions", () => {
  const validator = new Stage17ResourceScopeValidator();

  assert.throws(
    () => validator.validate({
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "database-1",
      action: "database.delete"
    }),
    /Unsupported/
  );
});

test("restore request requires explicit confirmation", () => {
  const validator = new Stage17RestoreRequestValidator();

  assert.throws(
    () => validator.validate({
      explicitlyRequested: false,
      destinationPath: "/tmp/database.sqlite",
      backupPath: "/tmp/backup.sqlite",
      operatorReference: "operator-1",
      projectId: "project-1"
    }),
    /confirmation/
  );
});

test("decision validator accepts valid matching decision", () => {
  const validator = new Stage17AuthorizationDecisionValidator({
    clock: () => 1000,
    maximumLifetimeMs: 5000
  });

  const decision = {
    authorized: true,
    authorizationId: "auth-1",
    principalId: "user-1",
    projectId: "project-1",
    resourceId: "database-1",
    action: "database.restore",
    operatorReference: "operator-1",
    issuedAt: 500,
    expiresAt: 2000
  };

  assert.equal(
    validator.validate(decision, {
      authorizationId: "auth-1",
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "database-1",
      action: "database.restore",
      operatorReference: "operator-1"
    }),
    true
  );
});

test("decision validator rejects mismatched project", () => {
  const validator = new Stage17AuthorizationDecisionValidator({
    clock: () => 1000
  });

  const decision = {
    authorized: true,
    authorizationId: "auth-1",
    principalId: "user-1",
    projectId: "project-1",
    resourceId: "database-1",
    action: "database.restore",
    operatorReference: "operator-1",
    issuedAt: 500,
    expiresAt: 2000
  };

  assert.throws(
    () => validator.validate(decision, {
      authorizationId: "auth-1",
      principalId: "user-1",
      projectId: "different-project",
      resourceId: "database-1",
      action: "database.restore",
      operatorReference: "operator-1"
    }),
    /projectId mismatch/
  );
});
