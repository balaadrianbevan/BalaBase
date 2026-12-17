
import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import path from "node:path";

import {
  DatabaseShardMigrationRecoveryAuthorizationStore
} from "./database-shard-migration-recovery-authorization-store.js";

import {
  DatabaseShardMigrationRecoveryAuthorization
} from "./database-shard-migration-recovery-authorization.js";

function fixture(t) {
  const directory = mkdtempSync(
    path.join(tmpdir(), "balabase-recovery-service-")
  );

  const store =
    new DatabaseShardMigrationRecoveryAuthorizationStore({
      databasePath: path.join(
        directory,
        "authorization.sqlite"
      )
    });

  const service =
    new DatabaseShardMigrationRecoveryAuthorization({
      authorizationStore: store
    });

  const history = {
    planId: "plan-1",
    userId: "user-1",
    projectId: "project-1",
    status: "RUNNING",
    checksum: "a".repeat(64),
    collectionCount: 2,
    recordCount: 4,
    metadata: {
      executionFencingToken: 3
    }
  };

  const evidence = {
    outcome: "VERIFIED_COPY",
    assessmentOnly: true,
    recordsModified: false,
    routingChanged: false,
    source: {
      checksum: "a".repeat(64),
      recordCount: 4
    },
    destination: {
      checksum: "a".repeat(64),
      recordCount: 4
    }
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

  const context = {
    history,
    evidence,
    completionReceipt,
    executorQuiescenceVerified: true,
    routingStateVerified: true
  };

  t.after(() => {
    service.close();
    store.close();

    rmSync(directory, {
      recursive: true,
      force: true
    });
  });

  return {
    service,
    store,
    history,
    evidence,
    completionReceipt,
    context
  };
}

function request(f) {
  return f.service.request({
    ...f.context,
    requesterId: "user-1",
    reason: "Request independent review of migration evidence.",
    expiresInMs: 60_000
  });
}

function approve(f, authorization) {
  return f.service.approve({
    ...f.context,
    requestId: authorization.requestId,
    approverId: "reviewer-1",
    reason: "Independent evidence review completed."
  });
}

function consume(f, authorization) {
  return f.service.consume({
    ...f.context,
    requestId: authorization.requestId,
    actorId: "reviewer-1"
  });
}

test("requires a persistent authorization store", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryAuthorization(),
    error =>
      error.code === "INVALID_AUTHORIZATION_STORE"
  );
});

test("rejects evidence that is not eligible for manual review", t => {
  const f = fixture(t);
  f.evidence.outcome = "UNKNOWN";

  assert.throws(
    () => request(f),
    error =>
      error.code === "NOT_ELIGIBLE_FOR_AUTHORIZATION"
  );
});

test("only the migration owner may request authorization", t => {
  const f = fixture(t);

  assert.throws(
    () => f.service.request({
      ...f.context,
      requesterId: "another-user",
      reason: "Unauthorized request."
    }),
    error => error.code === "REQUESTER_NOT_OWNER"
  );
});

test("creates a pending review request", t => {
  const f = fixture(t);

  const result = request(f);

  assert.equal(result.status, "PENDING");
  assert.equal(
    result.action,
    "MANUAL_RECONCILIATION_REVIEW"
  );
});

test("requires a different person to approve", t => {
  const f = fixture(t);
  const authorization = request(f);

  assert.throws(
    () => f.service.approve({
      ...f.context,
      requestId: authorization.requestId,
      approverId: "user-1",
      reason: "Self approval."
    }),
    error =>
      error.code === "SEPARATION_OF_DUTIES_REQUIRED"
  );
});

test("rejects approval if evidence changes", t => {
  const f = fixture(t);
  const authorization = request(f);

  f.evidence.destination.recordCount = 5;

  assert.throws(
    () => approve(f, authorization),
    error =>
      error.code === "EVIDENCE_FINGERPRINT_MISMATCH"
  );
});

test("approves and consumes an evidence-bound request", t => {
  const f = fixture(t);
  const authorization = request(f);

  const approved = approve(f, authorization);

  assert.equal(approved.status, "APPROVED");

  const receipt = consume(f, authorization);

  assert.equal(receipt.singleUse, true);
  assert.equal(
    receipt.action,
    "MANUAL_RECONCILIATION_REVIEW"
  );
  assert.equal(
    receipt.migrationExecutionAuthorized,
    false
  );
  assert.equal(receipt.sourceDeletionAuthorized, false);
  assert.equal(receipt.routingChangeAuthorized, false);
});

test("prevents consuming an authorization twice", t => {
  const f = fixture(t);
  const authorization = request(f);

  approve(f, authorization);
  consume(f, authorization);

  assert.throws(
    () => consume(f, authorization),
    error => error.code === "REQUEST_NOT_APPROVED"
  );
});

test("rejects a changed fencing token", t => {
  const f = fixture(t);
  const authorization = request(f);

  f.history.metadata.executionFencingToken = 4;

  assert.throws(
    () => approve(f, authorization),
    error =>
      error.code === "MIGRATION_IDENTITY_MISMATCH"
  );
});

test("closing service does not close persistent store", t => {
  const f = fixture(t);

  f.service.close();

  assert.equal(f.service.closed, true);
  assert.equal(f.store.closed, false);
});
