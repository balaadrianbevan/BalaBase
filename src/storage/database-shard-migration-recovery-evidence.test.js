
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY EVIDENCE TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  classifyMigrationEvidence,
  DatabaseShardMigrationRecoveryEvidenceError
} from "./database-shard-migration-recovery-evidence.js";

const checksum = "a".repeat(64);

const history = {
  checksum,
  collectionCount: 2,
  recordCount: 5
};

function snapshot(overrides = {}) {
  return {
    available: true,
    complete: true,
    collectionCount: 2,
    recordCount: 5,
    orphanRecordCount: 0,
    checksum,
    ...overrides
  };
}

function classify(source, destination, historyOverride = {}) {
  return classifyMigrationEvidence({
    history: { ...history, ...historyOverride },
    inspection: { source, destination }
  });
}

let passed = 0;

function test(name, callback) {
  try {
    callback();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

test("classifies matching source and destination", () => {
  const result = classify(snapshot(), snapshot());

  assert.equal(result.outcome, "VERIFIED_COPY");
});

test("classifies source-only evidence", () => {
  const result = classify(
    snapshot(),
    { available: false, complete: false }
  );

  assert.equal(result.outcome, "SOURCE_ONLY");
});

test("detects destination checksum divergence", () => {
  const result = classify(
    snapshot(),
    snapshot({ checksum: "b".repeat(64) })
  );

  assert.equal(result.outcome, "INCONSISTENT");
});

test("detects source checksum divergence", () => {
  const result = classify(
    snapshot({ checksum: "c".repeat(64) }),
    snapshot()
  );

  assert.equal(result.outcome, "INCONSISTENT");
});

test("returns unknown for incomplete inspection", () => {
  const result = classify(
    snapshot({ complete: false }),
    snapshot()
  );

  assert.equal(result.outcome, "UNKNOWN");
});

test("detects orphan records", () => {
  const result = classify(
    snapshot({ orphanRecordCount: 1 }),
    snapshot()
  );

  assert.equal(result.outcome, "INCONSISTENT");
});

test("rejects malformed history checksum as unknown evidence", () => {
  const result = classify(
    snapshot(),
    snapshot(),
    { checksum: "invalid" }
  );

  assert.equal(result.outcome, "UNKNOWN");
});

test("never authorizes automatic recovery", () => {
  const result = classify(snapshot(), snapshot());

  assert.equal(result.assessmentOnly, true);
  assert.equal(result.executorQuiescenceVerified, false);
  assert.equal(result.routingStateVerified, false);
  assert.equal(result.statusTransitionAllowed, false);
  assert.equal(result.automaticRecoveryAuthorized, false);
  assert.equal(result.retryAuthorized, false);
  assert.equal(result.deletionAuthorized, false);
  assert.equal(result.routingChangeAuthorized, false);
  assert.equal(result.recordsModified, false);
  assert.equal(result.routingChanged, false);
});

console.log(`\n${passed} recovery evidence tests passed.`);
