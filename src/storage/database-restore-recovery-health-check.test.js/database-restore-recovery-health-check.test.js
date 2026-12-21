
/*
 * BALABASE DATABASE RESTORE RECOVERY HEALTH CHECK TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryHealthCheck
} from "./database-restore-recovery-health-check.js";

function createFixture(options = {}) {
  return new DatabaseRestoreRecoveryHealthCheck({
    journal: {
      getIncompleteOperations() {
        return options.incomplete ?? [];
      }
    },
    lock: {
      isLocked() {
        return options.locked ?? false;
      }
    },
    auditStore: {
      verify() {
        return options.audit ?? {
          valid: true,
          records: 2
        };
      }
    }
  });
}

function test(name, callback) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

test("reports healthy destination", () => {
  const checker = createFixture();

  const result = checker.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.healthy, true);
  assert.equal(result.status, "healthy");
});

test("detects unresolved restore operations", () => {
  const checker = createFixture({
    incomplete: [{ operationId: "operation-1" }]
  });

  const result = checker.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.healthy, false);
  assert.ok(
    result.issues.some(
      issue => issue.code === "UNRESOLVED_RESTORE_OPERATIONS"
    )
  );
});

test("detects a locked destination", () => {
  const checker = createFixture({
    locked: true
  });

  const result = checker.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.destinationLocked, true);
  assert.equal(result.healthy, false);
});

test("detects invalid audit integrity", () => {
  const checker = createFixture({
    audit: {
      valid: false,
      reason: "Hash mismatch"
    }
  });

  const result = checker.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.healthy, false);
  assert.ok(
    result.issues.some(
      issue => issue.code === "AUDIT_INTEGRITY_FAILED"
    )
  );
});

test("requires destination path", () => {
  const checker = createFixture();

  assert.throws(
    () => checker.check({}),
    /destinationPath/
  );
});

test("reports multiple simultaneous issues", () => {
  const checker = createFixture({
    incomplete: [{ operationId: "operation-1" }],
    locked: true,
    audit: { valid: false }
  });

  const result = checker.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.healthy, false);
  assert.equal(result.issues.length, 3);
});

process.stdout.write(
  "\nHealth check tests passed: 6\n"
);
