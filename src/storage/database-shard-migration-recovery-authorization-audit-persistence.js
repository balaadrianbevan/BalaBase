
/*
 * BALABASE RECOVERY AUDIT PERSISTENCE SERVICE
 * Version: 1.4.0
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChain
} from "./database-shard-migration-recovery-authorization-audit-chain.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChainVerifier
} from "./database-shard-migration-recovery-authorization-audit-chain-verifier.js";

export class RecoveryAuditPersistenceError extends Error {
  constructor(message, code = "AUDIT_PERSISTENCE_ERROR") {
    super(message);
    this.name = "RecoveryAuditPersistenceError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuditPersistenceError(message, code);
}

function validId(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= 256;
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditPersistence {
  constructor(options = {}) {
    const {
      authorizationStore,
      chainStore,
      checkpointStore,
      authorizeRead
    } = options;

    if (
      !authorizationStore ||
      typeof authorizationStore.getRequest !== "function" ||
      typeof authorizationStore.listEvents !== "function"
    ) {
      fail("A compatible authorization store is required.", "INVALID_AUTHORIZATION_STORE");
    }

    if (
      !chainStore ||
      typeof chainStore.saveSnapshot !== "function" ||
      typeof chainStore.getLatest !== "function"
    ) {
      fail("A compatible chain store is required.", "INVALID_CHAIN_STORE");
    }

    if (
      !checkpointStore ||
      typeof checkpointStore.recordCheckpoint !== "function" ||
      typeof checkpointStore.verify !== "function"
    ) {
      fail("A compatible checkpoint store is required.", "INVALID_CHECKPOINT_STORE");
    }

    if (typeof authorizeRead !== "function") {
      fail("A trusted read-authorization callback is required.", "READ_AUTHORIZATION_REQUIRED");
    }

    this.authorizationStore = authorizationStore;
    this.chainStore = chainStore;
    this.checkpointStore = checkpointStore;
    this.authorizeRead = authorizeRead;

    this.chainBuilder =
      new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

    this.chainVerifier =
      new DatabaseShardMigrationRecoveryAuthorizationAuditChainVerifier();

    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      fail("The persistence service is closed.", "SERVICE_CLOSED");
    }
  }

  authorize(input, request) {
    const permission = this.authorizeRead(Object.freeze({
      actorId: input.actorId,
      userId: input.userId,
      projectId: input.projectId,
      requestId: input.requestId,
      requesterId: request.requesterId,
      approverId: request.approverId
    }));

    if (permission && typeof permission.then === "function") {
      fail(
        "Read authorization must be synchronous.",
        "ASYNC_AUTHORIZATION_UNSUPPORTED"
      );
    }

    if (permission !== true) {
      fail("Audit access denied.", "AUDIT_READ_DENIED");
    }
  }

  getAuthorizedRequest(input = {}) {
    if (
      ![
        input.requestId,
        input.userId,
        input.projectId,
        input.actorId
      ].every(validId)
    ) {
      fail("A complete audit access scope is required.", "INVALID_SCOPE");
    }

    const request = this.authorizationStore.getRequest(
      input.requestId,
      input.userId,
      input.projectId
    );

    if (!request) {
      fail("Authorization request not found.", "REQUEST_NOT_FOUND");
    }

    this.authorize(input, request);
    return request;
  }

  capture(input = {}) {
    this.ensureOpen();

    this.getAuthorizedRequest(input);

    const events = this.authorizationStore.listEvents(
      input.requestId,
      input.userId,
      input.projectId
    );

    if (!Array.isArray(events) || events.length === 0) {
      fail("No audit events are available.", "AUDIT_EVENTS_MISSING");
    }

    const chain = this.chainBuilder.create(events);
    const verification = this.chainVerifier.verify(chain);

    if (!verification.valid) {
      fail("The generated chain failed verification.", "CHAIN_VERIFICATION_FAILED");
    }

    const snapshot = this.chainStore.saveSnapshot(chain);

    const checkpoint = this.checkpointStore.recordCheckpoint({
      requestId: chain.requestId,
      revision: snapshot.revision,
      eventCount: chain.eventCount,
      headHash: chain.headHash,
      snapshotHash: snapshot.snapshotHash
    });

    return Object.freeze({
      saved: true,
      requestId: chain.requestId,
      revision: snapshot.revision,
      eventCount: chain.eventCount,
      headHash: chain.headHash,
      snapshotHash: snapshot.snapshotHash,
      checkpointHash: checkpoint.checkpointHash,
      alreadyExists: snapshot.alreadyExists === true,
      readOnly: true,
      migrationExecutionAuthorized: false,
      sourceDeletionAuthorized: false,
      routingChangeAuthorized: false
    });
  }

  verify(input = {}) {
    this.ensureOpen();

    this.getAuthorizedRequest(input);

    const snapshot = this.chainStore.getLatest(input.requestId);

    if (!snapshot) {
      return Object.freeze({
        valid: false,
        reason: "AUDIT_SNAPSHOT_NOT_FOUND",
        readOnly: true
      });
    }

    const chainResult = this.chainVerifier.verify(snapshot.chain);
    if (!chainResult.valid) {
      return Object.freeze({
        valid: false,
        reason: "AUDIT_CHAIN_INVALID",
        chainResult,
        readOnly: true
      });
    }

    const checkpointResult =
      this.checkpointStore.verify(input.requestId);

    if (!checkpointResult.valid) {
      return Object.freeze({
        valid: false,
        reason: "CHECKPOINT_INVALID",
        checkpointResult,
        readOnly: true
      });
    }

    const latestCheckpoint = checkpointResult.latest;

    const matching =
      latestCheckpoint.revision === snapshot.revision &&
      latestCheckpoint.eventCount === snapshot.eventCount &&
      latestCheckpoint.headHash === snapshot.headHash &&
      latestCheckpoint.snapshotHash === snapshot.snapshotHash;

    if (!matching) {
      return Object.freeze({
        valid: false,
        reason: "SNAPSHOT_CHECKPOINT_MISMATCH",
        readOnly: true
      });
    }

    return Object.freeze({
      valid: true,
      reason: "AUDIT_PERSISTENCE_VERIFIED",
      requestId: input.requestId,
      revision: snapshot.revision,
      eventCount: snapshot.eventCount,
      headHash: snapshot.headHash,
      snapshotHash: snapshot.snapshotHash,
      checkpointHash: latestCheckpoint.checkpointHash,
      readOnly: true,
      migrationExecutionAuthorized: false,
      sourceDeletionAuthorized: false,
      routingChangeAuthorized: false
    });
  }

  close() {
    this.closed = true;
    return { success: true };
  }
}
