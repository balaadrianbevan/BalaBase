
/*
 * BALABASE DATABASE RESTORE RECOVERY POLICY TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryPolicy
} from "./database-restore-recovery-policy.js";

let passed = 0;
let failed = 0;

function test(name, callback) {
  try {
    callback();
    passed++;
    process.stdout.write(`PASS: ${name}\n`);
  } catch (error) {
    failed++;
    process.stderr.write(`FAIL: ${name}\n`);
    process.stderr.write(`${error.stack}\n`);
  }
}

const policy = new DatabaseRestoreRecoveryPolicy();

test("Creates secure default policy", () => {
  assert.equal(policy.enabled, true);
  assert.equal(policy.requireOfflineConfirmation, true);
  assert.equal(policy.allowOverwrite, false);
  assert.equal(policy.requireExpectedSHA256, false);
  assert.equal(policy.maximumAttempts, 3);
});

test("Freezes policy configuration", () => {
  assert.equal(Object.isFrozen(policy), true);
});

test("Rejects non-object options", () => {
  assert.throws(
    () => new DatabaseRestoreRecoveryPolicy(null),
    /options must be an object/
  );
});

test("Rejects invalid boolean configuration", () => {
  assert.throws(
    () => new DatabaseRestoreRecoveryPolicy({
      enabled: "yes"
    }),
    /must be a boolean/
  );
});

test("Rejects invalid maximum attempts", () => {
  assert.throws(
    () => new DatabaseRestoreRecoveryPolicy({
      maximumAttempts: 0
    }),
    /maximumAttempts/
  );
});

test("Rejects restore when policy is disabled", () => {
  const disabled = new DatabaseRestoreRecoveryPolicy({
    enabled: false
  });

  assert.throws(
    () => disabled.validateRestore({
      confirmOfflineRestore: true
    }),
    /disabled/
  );
});

test("Requires offline confirmation", () => {
  assert.throws(
    () => policy.validateRestore({}),
    /offline restore confirmation/
  );
});

test("Rejects unauthorized overwrite", () => {
  assert.throws(
    () => policy.validateRestore({
      confirmOfflineRestore: true,
      overwrite: true
    }),
    /overwrite is prohibited/
  );
});

test("Accepts authorized overwrite", () => {
  const authorized = new DatabaseRestoreRecoveryPolicy({
    allowOverwrite: true
  });

  assert.equal(
    authorized.validateRestore({
      confirmOfflineRestore: true,
      overwrite: true
    }),
    true
  );
});

test("Requires valid SHA-256 when configured", () => {
  const strict = new DatabaseRestoreRecoveryPolicy({
    requireExpectedSHA256: true
  });

  assert.throws(
    () => strict.validateRestore({
      confirmOfflineRestore: true
    }),
    /SHA-256/
  );

  assert.equal(
    strict.validateRestore({
      confirmOfflineRestore: true,
      expectedSHA256: "a".repeat(64)
    }),
    true
  );
});

test("Exports policy configuration", () => {
  assert.deepEqual(policy.toJSON(), {
    enabled: true,
    requireOfflineConfirmation: true,
    allowOverwrite: false,
    requireExpectedSHA256: false,
    maximumAttempts: 3
  });
});

process.stdout.write("\n");
process.stdout.write(`PASSED: ${passed}\n`);
process.stdout.write(`FAILED: ${failed}\n`);
process.stdout.write(`TOTAL: ${passed + failed}\n`);

if (failed > 0) {
  process.exitCode = 1;
}
