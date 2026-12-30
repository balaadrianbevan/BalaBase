
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationContext
} from "../../src/storage/database-restore-recovery-authorization-context.js";

import {
  DatabaseRestoreRecoveryPermissionPolicy
} from "../../src/storage/database-restore-recovery-permission-policy.js";

import {
  DatabaseRestoreRecoveryRestoreRequestSecurityValidator
} from "../../src/storage/database-restore-recovery-restore-request-security-validator.js";

import {
  DatabaseRestoreRecoveryNotificationExecutionAuthorization
} from "../../src/storage/database-restore-recovery-notification-execution-authorization.js";

import {
  DatabaseRestoreRecoveryAuthorizationDecisionValidator
} from "../../src/storage/database-restore-recovery-authorization-decision-validator.js";

test("creates immutable authorization context", () => {
  const context =
    DatabaseRestoreRecoveryAuthorizationContext.create({
      principalId: "operator-1",
      principalType: "user",
      action: "database.restore",
      resourceId: "database-1",
      operatorReference: "change-1",
      issuedAt: 1000,
      expiresAt: 5000
    });

  assert.equal(context.principalId, "operator-1");
  assert.equal(Object.isFrozen(context), true);
});

test("rejects invalid authorization context", () => {
  assert.throws(() =>
    DatabaseRestoreRecoveryAuthorizationContext.create({
      principalId: "",
      principalType: "user",
      action: "database.restore",
      resourceId: "database-1",
      operatorReference: "change-1",
      issuedAt: 1000,
      expiresAt: 5000
    })
  );
});

test("denies unknown permissions", () => {
  const policy = new DatabaseRestoreRecoveryPermissionPolicy();

  assert.equal(policy.allows("database.unknown"), false);
});

test("restore request requires explicit authorization", () => {
  const validator =
    new DatabaseRestoreRecoveryRestoreRequestSecurityValidator();

  const result = validator.validate({
    explicitlyRequested: true,
    destinationPath: "/database/main.sqlite",
    backupPath: "/backup/main.sqlite",
    authorizationVerified: false,
    integrityVerified: true
  });

  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("authorization-required"));
});

test("notification execution rejects missing authorization", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
      clock: () => 2000
    });

  const authorization =
    new DatabaseRestoreRecoveryNotificationExecutionAuthorization({
      validator
    });

  const result = authorization.assess(null, {
    principalId: "worker-1",
    resourceId: "queue-1"
  });

  assert.equal(result.authorized, false);
});

test("notification execution rejects a mismatched resource", () => {
  const validator =
    new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
      clock: () => 2000
    });

  const authorization =
    new DatabaseRestoreRecoveryNotificationExecutionAuthorization({
      validator
    });

  const result = authorization.assess({
    authorizationId: "auth-2",
    principalId: "worker-1",
    action: "notification.worker.execute",
    resourceId: "queue-2",
    operatorReference: "change-2",
    authorized: true,
    issuedAt: 1000,
    expiresAt: 5000
  }, {
    principalId: "worker-1",
    resourceId: "queue-1"
  });

  assert.equal(result.authorized, false);
});
