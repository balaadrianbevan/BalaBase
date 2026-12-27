/*
 * BALABASE STAGE 17 LOCK AND FINGERPRINT TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthorizationExecutionLock
} from "../../src/storage/stage-17-authorization-execution-lock.js";

import {
  Stage17AuthorizationRequestFingerprint
} from "../../src/storage/stage-17-authorization-request-fingerprint.js";

test("lock prevents simultaneous resource acquisition", () => {
  const lock = new Stage17AuthorizationExecutionLock();

  const first = lock.acquire("database-1", "operation-1");
  const second = lock.acquire("database-1", "operation-2");

  assert.equal(first.acquired, true);
  assert.equal(second.acquired, false);
  assert.equal(lock.isLocked("database-1"), true);
});

test("lock can be released exactly once", () => {
  const lock = new Stage17AuthorizationExecutionLock();

  const result = lock.acquire("database-1", "operation-1");

  assert.equal(result.release(), true);
  assert.equal(result.release(), false);
  assert.equal(lock.isLocked("database-1"), false);
});

test("different resources can be locked independently", () => {
  const lock = new Stage17AuthorizationExecutionLock();

  const first = lock.acquire("database-1", "operation-1");
  const second = lock.acquire("database-2", "operation-2");

  assert.equal(first.acquired, true);
  assert.equal(second.acquired, true);
});

test("fingerprint is deterministic", () => {
  const fingerprint =
    new Stage17AuthorizationRequestFingerprint();

  const request = {
    principalId: "user-1",
    projectId: "project-1",
    resourceId: "database-1",
    action: "database.restore",
    operatorReference: "operator-1"
  };

  assert.equal(
    fingerprint.create(request),
    fingerprint.create(request)
  );
});

test("fingerprint detects changed request data", () => {
  const fingerprint =
    new Stage17AuthorizationRequestFingerprint();

  const original = {
    principalId: "user-1",
    projectId: "project-1",
    resourceId: "database-1",
    action: "database.restore",
    operatorReference: "operator-1"
  };

  const changed = {
    ...original,
    projectId: "project-2"
  };

  assert.notEqual(
    fingerprint.create(original),
    fingerprint.create(changed)
  );
});
