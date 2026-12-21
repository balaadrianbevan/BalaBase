
/*
 * BALABASE DATABASE RESTORE RECOVERY ALERT POLICY TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAlertPolicy
} from "./database-restore-recovery-alert-policy.js";

function test(name, callback) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

test("alerts on configured degraded conditions", () => {
  const policy = new DatabaseRestoreRecoveryAlertPolicy();

  assert.equal(
    policy.shouldAlert({
      healthy: false,
      issues: [
        { code: "DESTINATION_LOCKED" }
      ]
    }),
    true
  );
});

test("does not alert on healthy reports", () => {
  const policy = new DatabaseRestoreRecoveryAlertPolicy();

  assert.equal(
    policy.shouldAlert({
      healthy: true,
      issues: []
    }),
    false
  );
});

test("respects disabled policy", () => {
  const policy = new DatabaseRestoreRecoveryAlertPolicy({
    enabled: false
  });

  assert.equal(
    policy.shouldAlert({
      healthy: false,
      issues: [
        { code: "DESTINATION_LOCKED" }
      ]
    }),
    false
  );
});

test("ignores unconfigured issue codes", () => {
  const policy = new DatabaseRestoreRecoveryAlertPolicy({
    alertCodes: ["AUDIT_INTEGRITY_FAILED"]
  });

  assert.equal(
    policy.shouldAlert({
      healthy: false,
      issues: [
        { code: "DESTINATION_LOCKED" }
      ]
    }),
    false
  );
});

test("rejects invalid alert code lists", () => {
  assert.throws(
    () => new DatabaseRestoreRecoveryAlertPolicy({
      alertCodes: "DESTINATION_LOCKED"
    }),
    /array/
  );
});

test("exports policy configuration", () => {
  const policy = new DatabaseRestoreRecoveryAlertPolicy({
    enabled: false,
    alertOnRecovery: false
  });

  const result = policy.toJSON();

  assert.equal(result.enabled, false);
  assert.equal(result.alertOnRecovery, false);
});

process.stdout.write(
  "\nAlert policy tests passed: 6\n"
);
