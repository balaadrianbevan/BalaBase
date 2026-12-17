
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY AUTHORIZATION STORE
 * Module: Persistent Two-Person Recovery Authorization
 * Version: 1.0.1
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Persistent SQLite authorization records.
 * - Project and user isolation.
 * - Separation of requester and approver.
 * - Evidence fingerprint binding.
 * - Expiring approvals.
 * - Single-use authorization receipts.
 * - Append-only authorization events.
 * - No migration execution.
 * - No source deletion.
 * - No routing changes.
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

export class DatabaseShardMigrationRecoveryAuthorizationStoreError
  extends Error {
  constructor(
    message,
    code = "RECOVERY_AUTHORIZATION_STORE_ERROR"
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationRecoveryAuthorizationStoreError";
    this.code = code;
  }
}

const VALID_ACTION =
  "MANUAL_RECONCILIATION_REVIEW";

const VALID_STATUSES = new Set([
  "PENDING",
  "APPROVED",
  "CONSUMED",
  "EXPIRED"
]);

const VALID_EVENTS = new Set([
  "REQUESTED",
  "APPROVED",
  "CONSUMED",
  "EXPIRED"
]);

function fail(message, code = "INVALID_INPUT") {
  throw new DatabaseShardMigrationRecoveryAuthorizationStoreError(
    message,
    code
  );
}

function validateText(value, label, maximum = 256) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maximum
  ) {
    fail(`Invalid ${label}.`);
  }

  return value.trim();
}

function validateFingerprint(value) {
  if (
    typeof value !== "string" ||
    !/^[a-f0-9]{64}$/i.test(value)
  ) {
    fail(
      "A valid SHA-256 evidence fingerprint is required.",
      "INVALID_EVIDENCE_FINGERPRINT"
    );
  }

  return value.toLowerCase();
}

function validateToken(value) {
  if (
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    fail(
      "A valid execution fencing token is required.",
      "INVALID_FENCING_TOKEN"
    );
  }

  return value;
}

function validateDuration(value) {
  if (
    !Number.isSafeInteger(value) ||
    value < 60_000 ||
    value > 86_400_000
  ) {
    fail(
      "Authorization expiry must be between one minute and 24 hours.",
      "INVALID_EXPIRY"
    );
  }

  return value;
}

function mapRequest(row) {
  if (!row) {
    return null;
  }

  let status = row.status;

  if (
    status === "PENDING" &&
    Date.parse(row.expires_at) <= Date.now()
  ) {
    status = "EXPIRED";
  }

  return Object.freeze({
    requestId: row.request_id,
    planId: row.plan_id,
    userId: row.user_id,
    projectId: row.project_id,
    fencingToken: Number(row.fencing_token),
    action: row.action,
    requesterId: row.requester_id,
    requestReason: row.request_reason,
    evidenceFingerprint: row.evidence_fingerprint,
    status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    approverId: row.approver_id,
    approvalReason: row.approval_reason,
    approvedAt: row.approved_at,
    consumedBy: row.consumed_by,
    consumedAt: row.consumed_at
  });
}

function mapEvent(row) {
  if (!row) {
    return null;
  }

  return Object.freeze({
    eventId: row.event_id,
    requestId: row.request_id,
    planId: row.plan_id,
    userId: row.user_id,
    projectId: row.project_id,
    actorId: row.actor_id,
    eventType: row.event_type,
    details: JSON.parse(row.details_json),
    createdAt: row.created_at
  });
}

export class DatabaseShardMigrationRecoveryAuthorizationStore {
  constructor(options = {}) {
    const databasePath =
      options.databasePath ??
      "./data/balabase-migration-recovery-authorizations.sqlite";

    if (
      typeof databasePath !== "string" ||
      !databasePath.trim()
    ) {
      fail(
        "A valid database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    if (databasePath === ":memory:") {
      this.databasePath = ":memory:";
    } else {
      this.databasePath = path.resolve(databasePath);

      mkdirSync(path.dirname(this.databasePath), {
        recursive: true
      });
    }

    this.database = new DatabaseSync(
      this.databasePath
    );

    this.closed = false;

    this.database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS
      shard_recovery_authorization_requests (
        request_id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        fencing_token INTEGER NOT NULL
          CHECK(fencing_token > 0),
        action TEXT NOT NULL
          CHECK(action = 'MANUAL_RECONCILIATION_REVIEW'),
        requester_id TEXT NOT NULL,
        request_reason TEXT NOT NULL,
        evidence_fingerprint TEXT NOT NULL,
        status TEXT NOT NULL
          CHECK(status IN (
            'PENDING',
            'APPROVED',
            'CONSUMED',
            'EXPIRED'
          )),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        approver_id TEXT,
        approval_reason TEXT,
        approved_at TEXT,
        consumed_by TEXT,
        consumed_at TEXT
      );

      CREATE INDEX IF NOT EXISTS
      idx_recovery_authorization_scope
      ON shard_recovery_authorization_requests(
        user_id,
        project_id,
        plan_id
      );

      CREATE TABLE IF NOT EXISTS
      shard_recovery_authorization_events (
        event_id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(request_id)
          REFERENCES shard_recovery_authorization_requests(
            request_id
          )
      );

      CREATE INDEX IF NOT EXISTS
      idx_recovery_authorization_events_scope
      ON shard_recovery_authorization_events(
        request_id,
        user_id,
        project_id
      );
    `);
  }

  ensureOpen() {
    if (this.closed) {
      fail(
        "Authorization store is closed.",
        "STORE_CLOSED"
      );
    }
  }

  insertEvent(request, actorId, eventType, details = {}) {
    if (!VALID_EVENTS.has(eventType)) {
      fail(
        "Invalid authorization event type.",
        "INVALID_EVENT_TYPE"
      );
    }

    const serialized = JSON.stringify(details);

    if (
      typeof serialized !== "string" ||
      serialized.length > 8192
    ) {
      fail(
        "Authorization event details are invalid or too large.",
        "INVALID_EVENT_DETAILS"
      );
    }

    const event = {
      eventId: randomUUID(),
      requestId: request.requestId,
      planId: request.planId,
      userId: request.userId,
      projectId: request.projectId,
      actorId,
      eventType,
      details,
      createdAt: new Date().toISOString()
    };

    this.database.prepare(`
      INSERT INTO shard_recovery_authorization_events (
        event_id,
        request_id,
        plan_id,
        user_id,
        project_id,
        actor_id,
        event_type,
        details_json,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      event.eventId,
      event.requestId,
      event.planId,
      event.userId,
      event.projectId,
      event.actorId,
      event.eventType,
      serialized,
      event.createdAt
    );

    return event;
  }

  createRequest(input = {}) {
    this.ensureOpen();

    const planId = validateText(input.planId, "plan ID");
    const userId = validateText(input.userId, "user ID");

    const projectId = validateText(
      input.projectId,
      "project ID"
    );

    const requesterId = validateText(
      input.requesterId,
      "requester ID"
    );

    if (requesterId !== userId) {
      fail(
        "Only the project owner may request this authorization.",
        "REQUESTER_NOT_OWNER"
      );
    }

    if (input.action !== VALID_ACTION) {
      fail(
        "Only manual reconciliation review can be authorized.",
        "UNSUPPORTED_AUTHORIZATION_ACTION"
      );
    }

    const fencingToken =
      validateToken(input.fencingToken);

    const reason = validateText(
      input.reason,
      "request reason",
      2000
    );

    const evidenceFingerprint =
      validateFingerprint(input.evidenceFingerprint);

    const expiresInMs = validateDuration(
      input.expiresInMs ?? 900_000
    );

    const requestId = randomUUID();
    const createdAt = new Date();

    const expiresAt = new Date(
      createdAt.getTime() + expiresInMs
    );

    const request = {
      requestId,
      planId,
      userId,
      projectId,
      fencingToken,
      action: VALID_ACTION,
      requesterId,
      requestReason: reason,
      evidenceFingerprint,
      status: "PENDING",
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      approverId: null,
      approvalReason: null,
      approvedAt: null,
      consumedBy: null,
      consumedAt: null
    };

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.database.prepare(`
        INSERT INTO shard_recovery_authorization_requests (
          request_id,
          plan_id,
          user_id,
          project_id,
          fencing_token,
          action,
          requester_id,
          request_reason,
          evidence_fingerprint,
          status,
          created_at,
          expires_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        request.requestId,
        request.planId,
        request.userId,
        request.projectId,
        request.fencingToken,
        request.action,
        request.requesterId,
        request.requestReason,
        request.evidenceFingerprint,
        request.status,
        request.createdAt,
        request.expiresAt
      );

      this.insertEvent(
        request,
        requesterId,
        "REQUESTED",
        {
          action: VALID_ACTION,
          evidenceFingerprint
        }
      );

      this.database.exec("COMMIT");
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {}

      throw error;
    }

    return this.getRequest(
      requestId,
      userId,
      projectId
    );
  }

  getRequest(requestId, userId, projectId) {
    this.ensureOpen();

    const id = validateText(requestId, "request ID");
    const owner = validateText(userId, "user ID");
    const project = validateText(projectId, "project ID");

    const row = this.database.prepare(`
      SELECT *
      FROM shard_recovery_authorization_requests
      WHERE request_id = ?
        AND user_id = ?
        AND project_id = ?
      LIMIT 1
    `).get(id, owner, project);

    return mapRequest(row);
  }

  approveRequest(input = {}) {
    this.ensureOpen();

    const requestId = validateText(
      input.requestId,
      "request ID"
    );

    const userId = validateText(
      input.userId,
      "user ID"
    );

    const projectId = validateText(
      input.projectId,
      "project ID"
    );

    const approverId = validateText(
      input.approverId,
      "approver ID"
    );

    const reason = validateText(
      input.reason,
      "approval reason",
      2000
    );

    const fingerprint = validateFingerprint(
      input.evidenceFingerprint
    );

    let expired = false;

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const row = this.database.prepare(`
        SELECT *
        FROM shard_recovery_authorization_requests
        WHERE request_id = ?
          AND user_id = ?
          AND project_id = ?
        LIMIT 1
      `).get(requestId, userId, projectId);

      if (!row) {
        fail(
          "Authorization request was not found.",
          "REQUEST_NOT_FOUND"
        );
      }

      if (Date.parse(row.expires_at) <= Date.now()) {
        this.database.prepare(`
          UPDATE shard_recovery_authorization_requests
          SET status = 'EXPIRED'
          WHERE request_id = ?
        `).run(requestId);

        this.insertEvent(
          mapRequest(row),
          approverId,
          "EXPIRED",
          {}
        );

        expired = true;
      } else {
        if (row.status !== "PENDING") {
          fail(
            "Only pending requests can be approved.",
            "REQUEST_NOT_PENDING"
          );
        }

        if (approverId === row.requester_id) {
          fail(
            "The requester cannot approve their own request.",
            "SEPARATION_OF_DUTIES_REQUIRED"
          );
        }

        if (fingerprint !== row.evidence_fingerprint) {
          fail(
            "The evidence has changed since the request.",
            "EVIDENCE_FINGERPRINT_MISMATCH"
          );
        }

        const approvedAt = new Date().toISOString();

        const update = this.database.prepare(`
          UPDATE shard_recovery_authorization_requests
          SET
            status = 'APPROVED',
            approver_id = ?,
            approval_reason = ?,
            approved_at = ?
          WHERE request_id = ?
            AND status = 'PENDING'
        `).run(
          approverId,
          reason,
          approvedAt,
          requestId
        );

        if (Number(update.changes) !== 1) {
          fail(
            "Authorization request could not be approved.",
            "AUTHORIZATION_APPROVAL_FAILED"
          );
        }

        this.insertEvent(
          mapRequest(row),
          approverId,
          "APPROVED",
          {
            evidenceFingerprint: fingerprint
          }
        );
      }

      this.database.exec("COMMIT");
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {}

      throw error;
    }

    if (expired) {
      fail(
        "Authorization request has expired.",
        "AUTHORIZATION_EXPIRED"
      );
    }

    return this.getRequest(
      requestId,
      userId,
      projectId
    );
  }

  consumeRequest(input = {}) {
    this.ensureOpen();

    const requestId = validateText(
      input.requestId,
      "request ID"
    );

    const userId = validateText(
      input.userId,
      "user ID"
    );

    const projectId = validateText(
      input.projectId,
      "project ID"
    );

    const actorId = validateText(
      input.actorId,
      "actor ID"
    );

    const fingerprint = validateFingerprint(
      input.evidenceFingerprint
    );

    let expired = false;
    let receipt = null;

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const row = this.database.prepare(`
        SELECT *
        FROM shard_recovery_authorization_requests
        WHERE request_id = ?
          AND user_id = ?
          AND project_id = ?
        LIMIT 1
      `).get(requestId, userId, projectId);

      if (!row) {
        fail(
          "Authorization request was not found.",
          "REQUEST_NOT_FOUND"
        );
      }

      if (Date.parse(row.expires_at) <= Date.now()) {
        this.database.prepare(`
          UPDATE shard_recovery_authorization_requests
          SET status = 'EXPIRED'
          WHERE request_id = ?
        `).run(requestId);

        this.insertEvent(
          mapRequest(row),
          actorId,
          "EXPIRED",
          {}
        );

        expired = true;
      } else {
        if (row.status !== "APPROVED") {
          fail(
            "Only approved requests can be consumed.",
            "REQUEST_NOT_APPROVED"
          );
        }

        if (actorId !== row.approver_id) {
          fail(
            "Only the approving reviewer may consume this authorization.",
            "CONSUMER_NOT_APPROVER"
          );
        }

        if (fingerprint !== row.evidence_fingerprint) {
          fail(
            "The evidence has changed since approval.",
            "EVIDENCE_FINGERPRINT_MISMATCH"
          );
        }

        const consumedAt = new Date().toISOString();

        const update = this.database.prepare(`
          UPDATE shard_recovery_authorization_requests
          SET
            status = 'CONSUMED',
            consumed_by = ?,
            consumed_at = ?
          WHERE request_id = ?
            AND status = 'APPROVED'
        `).run(
          actorId,
          consumedAt,
          requestId
        );

        if (Number(update.changes) !== 1) {
          fail(
            "Authorization could not be consumed exactly once.",
            "AUTHORIZATION_CONSUMPTION_FAILED"
          );
        }

        receipt = {
          requestId,
          planId: row.plan_id,
          userId: row.user_id,
          projectId: row.project_id,
          fencingToken: Number(row.fencing_token),
          action: VALID_ACTION,
          requesterId: row.requester_id,
          approverId: row.approver_id,
          consumedBy: actorId,
          evidenceFingerprint: fingerprint,
          consumedAt,
          singleUse: true,
          migrationExecutionAuthorized: false,
          sourceDeletionAuthorized: false,
          routingChangeAuthorized: false
        };

        this.insertEvent(
          mapRequest(row),
          actorId,
          "CONSUMED",
          {
            action: VALID_ACTION,
            singleUse: true
          }
        );
      }

      this.database.exec("COMMIT");
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {}

      throw error;
    }

    if (expired) {
      fail(
        "Authorization request has expired.",
        "AUTHORIZATION_EXPIRED"
      );
    }

    return Object.freeze(receipt);
  }

  listEvents(requestId, userId, projectId) {
    this.ensureOpen();

    const id = validateText(requestId, "request ID");
    const owner = validateText(userId, "user ID");
    const project = validateText(projectId, "project ID");

    const rows = this.database.prepare(`
      SELECT *
      FROM shard_recovery_authorization_events
      WHERE request_id = ?
        AND user_id = ?
        AND project_id = ?
      ORDER BY rowid ASC
    `).all(id, owner, project);

    return rows.map(mapEvent);
  }

  close() {
    if (this.closed) {
      return {
        success: true,
        alreadyClosed: true
      };
    }

    this.database.close();
    this.closed = true;

    return {
      success: true,
      alreadyClosed: false
    };
  }
}
