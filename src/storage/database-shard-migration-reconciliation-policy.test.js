
import test from "node:test";
import assert from "node:assert/strict";

import {
  assessMigrationReconciliation,
  DatabaseShardMigrationReconciliationPolicyError
} from "./database-shard-migration-reconciliation-policy.js";

function fixture() {
  const history = {
    planId: "plan-1",
    userId: "user-1",
    projectId: "project-1",
    status: "RUNNING",
    metadata: {
      executionFencingToken: 3
    }
  };

  const evidence = {
    outcome: "VERIFIED_COPY",
    assessmentOnly: true,
    recordsModified: false,
    routingChanged: false
  };

  const completionReceipt = {
    planId: "plan-1",
    ownerId: "user-1",
    fencingToken: 3,
    outcomeStatus: "EXECUTION_RETURNED",
    outcome: {
      status: "EXECUTION_RETURNED"
    }
  };

  return {
    history,
    evidence,
    completionReceipt
  };
}

test("requires history and evidence", () => {
  assert.throws(
    () => assessMigrationReconciliation(),
    error => error.code === "EVIDENCE_REQUIRED"
  );
});

test("rejects incomplete migration identity", () => {
  const f = fixture();
  f.history.planId = "";

  assert.throws(
    () => assessMigrationReconciliation(f),
    error =>
      error.code === "INVALID_MIGRATION_IDENTITY"
  );
});

test("inconsistent evidence requires manual investigation", () => {
  const f = fixture();
  f.evidence.outcome = "INCONSISTENT";

  const decision = assessMigrationReconciliation(f);

  assert.equal(
    decision.recommendation,
    "DATA_INCONSISTENCY_DETECTED"
  );
});

test("source-only evidence requires review", () => {
  const f = fixture();
  f.evidence.outcome = "SOURCE_ONLY";

  const decision = assessMigrationReconciliation(f);

  assert.equal(
    decision.recommendation,
    "SOURCE_ONLY_REVIEW_REQUIRED"
  );
});

test("unknown evidence cannot authorize reconciliation", () => {
  const f = fixture();
  f.evidence.outcome = "UNKNOWN";

  const decision = assessMigrationReconciliation(f);

  assert.equal(
    decision.recommendation,
    "INSUFFICIENT_EVIDENCE"
  );
  assert.equal(
    decision.automaticRecoveryAuthorized,
    false
  );
});

test("requires a durable completion receipt", () => {
  const f = fixture();
  f.completionReceipt = null;

  const decision = assessMigrationReconciliation(f);

  assert.equal(
    decision.recommendation,
    "COMPLETION_RECEIPT_REQUIRED"
  );
});

test("rejects mismatched receipt identity", () => {
  const f = fixture();
  f.completionReceipt.ownerId = "another-user";

  const decision = assessMigrationReconciliation(f);

  assert.equal(
    decision.recommendation,
    "MANUAL_REVIEW_REQUIRED"
  );
});

test("rejects mismatched fencing token", () => {
  const f = fixture();
  f.completionReceipt.fencingToken = 4;

  const decision = assessMigrationReconciliation(f);

  assert.equal(
    decision.recommendation,
    "MANUAL_REVIEW_REQUIRED"
  );
});

test("requires executor quiescence verification", () => {
  const f = fixture();

  const decision = assessMigrationReconciliation({
    ...f,
    executorQuiescenceVerified: false,
    routingStateVerified: true
  });

  assert.equal(
    decision.recommendation,
    "EXECUTOR_QUIESCENCE_REQUIRED"
  );
});

test("requires routing verification", () => {
  const f = fixture();

  const decision = assessMigrationReconciliation({
    ...f,
    executorQuiescenceVerified: true,
    routingStateVerified: false
  });

  assert.equal(
    decision.recommendation,
    "ROUTING_VERIFICATION_REQUIRED"
  );
});

test("allows recommendation for human review only when all gates pass", () => {
  const f = fixture();

  const decision = assessMigrationReconciliation({
    ...f,
    executorQuiescenceVerified: true,
    routingStateVerified: true
  });

  assert.equal(
    decision.recommendation,
    "ELIGIBLE_FOR_MANUAL_REVIEW"
  );

  assert.equal(decision.humanReviewRequired, true);
  assert.equal(decision.statusTransitionAllowed, false);
  assert.equal(decision.automaticRecoveryAuthorized, false);
  assert.equal(decision.retryAuthorized, false);
  assert.equal(decision.deletionAuthorized, false);
  assert.equal(decision.routingChangeAuthorized, false);
  assert.equal(decision.recordsModified, false);
  assert.equal(decision.routingChanged, false);
});

test("rejects evidence that violates read-only guarantees", () => {
  const f = fixture();
  f.evidence.recordsModified = true;

  const decision = assessMigrationReconciliation({
    ...f,
    executorQuiescenceVerified: true,
    routingStateVerified: true
  });

  assert.equal(
    decision.recommendation,
    "MANUAL_REVIEW_REQUIRED"
  );
});
