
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

const fingerprint = "a".repeat(64);

function setup(t) {
  const directory = mkdtempSync(
    path.join(tmpdir(), "balabase-recovery-auth-")
  );

  const store =
    new DatabaseShardMigrationRecoveryAuthorizationStore({
      databasePath: path.join(
        directory,
        "authorization.sqlite"
      )
    });

  t.after(() => {
    store.close();

    rmSync(directory, {
      recursive: true,
      force: true
    });
  });

  return store;
}

function createRequest(store, overrides = {}) {
  return store.createRequest({
    planId: "plan-1",
    userId: "user-1",
    projectId: "project-1",
    fencingToken: 3,
    action: "MANUAL_RECONCILIATION_REVIEW",
    requesterId: "user-1",
    reason: "Request manual migration reconciliation review.",
    evidenceFingerprint: fingerprint,
    expiresInMs: 60_000,
    ...overrides
  });
}

function approve(store, request) {
  return store.approveRequest({
    requestId: request.requestId,
    userId: "user-1",
    projectId: "project-1",
    approverId: "reviewer-1",
    reason: "Evidence reviewed independently.",
    evidenceFingerprint: fingerprint
  });
}

function consume(store, request) {
  return store.consumeRequest({
    requestId: request.requestId,
    userId: "user-1",
    projectId: "project-1",
    actorId: "reviewer-1",
    evidenceFingerprint: fingerprint
  });
}

test("creates a pending authorization request", t => {
  const store = setup(t);

  const request = createRequest(store);

  assert.equal(request.status, "PENDING");
  assert.equal(request.action, "MANUAL_RECONCILIATION_REVIEW");
  assert.equal(request.requesterId, "user-1");
  assert.equal(request.fencingToken, 3);
});

test("isolates requests by user and project", t => {
  const store = setup(t);

  const request = createRequest(store);

  assert.equal(
    store.getRequest(
      request.requestId,
      "another-user",
      "project-1"
    ),
    null
  );

  assert.equal(
    store.getRequest(
      request.requestId,
      "user-1",
      "another-project"
    ),
    null
  );
});

test("rejects requester identities that do not match the owner", t => {
  const store = setup(t);

  assert.throws(
    () => createRequest(store, {
      requesterId: "another-user"
    }),
    error => error.code === "REQUESTER_NOT_OWNER"
  );
});

test("rejects unsupported authorization actions", t => {
  const store = setup(t);

  assert.throws(
    () => createRequest(store, {
      action: "RETRY_MIGRATION"
    }),
    error =>
      error.code === "UNSUPPORTED_AUTHORIZATION_ACTION"
  );
});

test("requires a different approver", t => {
  const store = setup(t);
  const request = createRequest(store);

  assert.throws(
    () => store.approveRequest({
      requestId: request.requestId,
      userId: "user-1",
      projectId: "project-1",
      approverId: "user-1",
      reason: "Self approval attempt.",
      evidenceFingerprint: fingerprint
    }),
    error =>
      error.code === "SEPARATION_OF_DUTIES_REQUIRED"
  );
});

test("approves a request with a separate reviewer", t => {
  const store = setup(t);
  const request = createRequest(store);

  const approved = approve(store, request);

  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.approverId, "reviewer-1");
  assert.ok(approved.approvedAt);
});

test("rejects changed evidence fingerprints", t => {
  const store = setup(t);
  const request = createRequest(store);

  assert.throws(
    () => store.approveRequest({
      requestId: request.requestId,
      userId: "user-1",
      projectId: "project-1",
      approverId: "reviewer-1",
      reason: "Review.",
      evidenceFingerprint: "b".repeat(64)
    }),
    error =>
      error.code === "EVIDENCE_FINGERPRINT_MISMATCH"
  );
});

test("cannot consume a pending request", t => {
  const store = setup(t);
  const request = createRequest(store);

  assert.throws(
    () => consume(store, request),
    error => error.code === "REQUEST_NOT_APPROVED"
  );
});

test("consumes an approved request exactly once", t => {
  const store = setup(t);
  const request = createRequest(store);

  approve(store, request);

  const receipt = consume(store, request);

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

  assert.equal(
    store.getRequest(
      request.requestId,
      "user-1",
      "project-1"
    ).status,
    "CONSUMED"
  );
});

test("only the approving reviewer can consume", t => {
  const store = setup(t);
  const request = createRequest(store);

  approve(store, request);

  assert.throws(
    () => store.consumeRequest({
      requestId: request.requestId,
      userId: "user-1",
      projectId: "project-1",
      actorId: "another-reviewer",
      evidenceFingerprint: fingerprint
    }),
    error => error.code === "CONSUMER_NOT_APPROVER"
  );
});

test("rejects second consumption", t => {
  const store = setup(t);
  const request = createRequest(store);

  approve(store, request);
  consume(store, request);

  assert.throws(
    () => consume(store, request),
    error => error.code === "REQUEST_NOT_APPROVED"
  );
});

test("expires authorization requests", t => {
  const store = setup(t);
  const request = createRequest(store);

  store.database.prepare(`
    UPDATE shard_recovery_authorization_requests
    SET expires_at = ?
    WHERE request_id = ?
  `).run(
    new Date(Date.now() - 1000).toISOString(),
    request.requestId
  );

  assert.throws(
    () => approve(store, request),
    error => error.code === "AUTHORIZATION_EXPIRED"
  );

  assert.equal(
    store.getRequest(
      request.requestId,
      "user-1",
      "project-1"
    ).status,
    "EXPIRED"
  );
});

test("records request, approval and consumption events", t => {
  const store = setup(t);
  const request = createRequest(store);

  approve(store, request);
  consume(store, request);

  const events = store.listEvents(
    request.requestId,
    "user-1",
    "project-1"
  );

  assert.deepEqual(
    events.map(event => event.eventType),
    ["REQUESTED", "APPROVED", "CONSUMED"]
  );
});

test("closes safely", t => {
  const store = setup(t);

  assert.equal(store.close().success, true);
  assert.equal(store.closed, true);
});
