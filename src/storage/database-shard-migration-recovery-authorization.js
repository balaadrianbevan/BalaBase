
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY AUTHORIZATION
 * Module: Evidence-Bound Two-Person Authorization Service
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * The service authorizes MANUAL RECONCILIATION REVIEW only.
 *
 * It does not:
 * - Execute migrations.
 * - Retry migrations.
 * - Modify database records.
 * - Delete source records.
 * - Change routing.
 */

import { createHash } from "node:crypto";

import {
  assessMigrationReconciliation
} from "./database-shard-migration-reconciliation-policy.js";

export class DatabaseShardMigrationRecoveryAuthorizationError
  extends Error {
  constructor(
    message,
    code = "RECOVERY_AUTHORIZATION_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationRecoveryAuthorizationError";
    this.code = code;
  }
}

function fail(message, code = "INVALID_INPUT") {
  throw new DatabaseShardMigrationRecoveryAuthorizationError(
    message,
    code
  );
}

function validId(value) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= 256
  );
}

function stableValue(value) {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }

  if (
    value &&
    typeof value === "object"
  ) {
    const result = {};

    for (const key of Object.keys(value).sort()) {
      result[key] = stableValue(value[key]);
    }

    return result;
  }

  return value;
}

function createFingerprint(context) {
  let serialized;

  try {
    serialized = JSON.stringify(
      stableValue(context)
    );
  } catch {
    fail(
      "Recovery evidence cannot be fingerprinted.",
      "INVALID_EVIDENCE"
    );
  }

  if (typeof serialized !== "string") {
    fail(
      "Recovery evidence is not serializable.",
      "INVALID_EVIDENCE"
    );
  }

  return createHash("sha256")
    .update(serialized)
    .digest("hex");
}

export class DatabaseShardMigrationRecoveryAuthorization {
  constructor(options = {}) {
    const {
      authorizationStore,
      policy = assessMigrationReconciliation
    } = options;

    if (
      !authorizationStore ||
      typeof authorizationStore.createRequest !== "function" ||
      typeof authorizationStore.getRequest !== "function" ||
      typeof authorizationStore.approveRequest !== "function" ||
      typeof authorizationStore.consumeRequest !== "function"
    ) {
      fail(
        "A compatible persistent authorization store is required.",
        "INVALID_AUTHORIZATION_STORE"
      );
    }

    if (typeof policy !== "function") {
      fail(
        "A valid reconciliation policy is required.",
        "INVALID_RECONCILIATION_POLICY"
      );
    }

    this.authorizationStore = authorizationStore;
    this.policy = policy;
    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      fail(
        "Recovery authorization service is closed.",
        "SERVICE_CLOSED"
      );
    }

    if (this.authorizationStore.closed === true) {
      fail(
        "Authorization store is closed.",
        "STORE_CLOSED"
      );
    }
  }

  evaluate(input = {}) {
    const {
      history,
      evidence,
      completionReceipt,
      executorQuiescenceVerified,
      routingStateVerified
    } = input;

    if (!history || !evidence) {
      fail(
        "Migration history and recovery evidence are required.",
        "EVIDENCE_REQUIRED"
      );
    }

    const decision = this.policy({
      history,
      evidence,
      completionReceipt,
      executorQuiescenceVerified,
      routingStateVerified
    });

    if (
      decision.recommendation !==
      "ELIGIBLE_FOR_MANUAL_REVIEW"
    ) {
      fail(
        `Recovery authorization is not eligible: ${decision.reason}`,
        "NOT_ELIGIBLE_FOR_AUTHORIZATION"
      );
    }

    if (
      decision.automaticRecoveryAuthorized !== false ||
      decision.retryAuthorized !== false ||
      decision.deletionAuthorized !== false ||
      decision.routingChangeAuthorized !== false
    ) {
      fail(
        "The reconciliation policy violated the authorization boundary.",
        "UNSAFE_POLICY_RESULT"
      );
    }

    return decision;
  }

  getFingerprint(input) {
    const {
      history,
      evidence,
      completionReceipt,
      executorQuiescenceVerified,
      routingStateVerified
    } = input;

    return createFingerprint({
      planId: history.planId,
      userId: history.userId,
      projectId: history.projectId,
      status: history.status,
      executionFencingToken:
        history.metadata?.executionFencingToken,
      checksum: history.checksum,
      collectionCount: history.collectionCount,
      recordCount: history.recordCount,
      evidence,
      completionReceipt,
      executorQuiescenceVerified,
      routingStateVerified
    });
  }

  validateOwner(input) {
    if (
      !validId(input.requesterId) ||
      input.requesterId !== input.history?.userId
    ) {
      fail(
        "The authenticated requester must be the migration owner.",
        "REQUESTER_NOT_OWNER"
      );
    }
  }

  validateRequestContext(input) {
    if (
      !validId(input.requestId) ||
      !validId(input.history?.planId) ||
      !validId(input.history?.userId) ||
      !validId(input.history?.projectId)
    ) {
      fail(
        "A valid request and migration identity are required.",
        "INVALID_AUTHORIZATION_IDENTITY"
      );
    }

    const request =
      this.authorizationStore.getRequest(
        input.requestId,
        input.history.userId,
        input.history.projectId
      );

    if (!request) {
      fail(
        "Authorization request was not found.",
        "REQUEST_NOT_FOUND"
      );
    }

    if (
      request.planId !== input.history.planId ||
      request.fencingToken !==
        input.history.metadata?.executionFencingToken
    ) {
      fail(
        "Authorization request does not match the current migration execution.",
        "MIGRATION_IDENTITY_MISMATCH"
      );
    }

    return request;
  }

  request(input = {}) {
    this.ensureOpen();

    this.validateOwner(input);
    this.evaluate(input);

    const fingerprint = this.getFingerprint(input);

    return this.authorizationStore.createRequest({
      planId: input.history.planId,
      userId: input.history.userId,
      projectId: input.history.projectId,
      fencingToken:
        input.history.metadata.executionFencingToken,
      action: "MANUAL_RECONCILIATION_REVIEW",
      requesterId: input.requesterId,
      reason: input.reason,
      evidenceFingerprint: fingerprint,
      expiresInMs: input.expiresInMs
    });
  }

  approve(input = {}) {
    this.ensureOpen();

    const request = this.validateRequestContext(input);

    if (!validId(input.approverId)) {
      fail(
        "A verified approver identity is required.",
        "INVALID_APPROVER"
      );
    }

    if (input.approverId === request.requesterId) {
      fail(
        "The requester cannot approve their own request.",
        "SEPARATION_OF_DUTIES_REQUIRED"
      );
    }

    this.evaluate(input);

    const fingerprint = this.getFingerprint(input);

    if (
      fingerprint !== request.evidenceFingerprint
    ) {
      fail(
        "Migration evidence has changed since the request.",
        "EVIDENCE_FINGERPRINT_MISMATCH"
      );
    }

    return this.authorizationStore.approveRequest({
      requestId: input.requestId,
      userId: input.history.userId,
      projectId: input.history.projectId,
      approverId: input.approverId,
      reason: input.reason,
      evidenceFingerprint: fingerprint
    });
  }

  consume(input = {}) {
    this.ensureOpen();

    const request = this.validateRequestContext(input);

    if (!validId(input.actorId)) {
      fail(
        "A verified consuming actor is required.",
        "INVALID_CONSUMER"
      );
    }

    this.evaluate(input);

    const fingerprint = this.getFingerprint(input);

    if (
      fingerprint !== request.evidenceFingerprint
    ) {
      fail(
        "Migration evidence has changed since approval.",
        "EVIDENCE_FINGERPRINT_MISMATCH"
      );
    }

    return this.authorizationStore.consumeRequest({
      requestId: input.requestId,
      userId: input.history.userId,
      projectId: input.history.projectId,
      actorId: input.actorId,
      evidenceFingerprint: fingerprint
    });
  }

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
}
