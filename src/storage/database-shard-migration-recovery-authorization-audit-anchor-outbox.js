
/*
 * BALABASE RECOVERY AUDIT ANCHOR OUTBOX
 * Version: 1.5.0
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

export class RecoveryAuditAnchorOutboxError extends Error {
  constructor(message, code = "ANCHOR_OUTBOX_ERROR") {
    super(message);
    this.name = "RecoveryAuditAnchorOutboxError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuditAnchorOutboxError(message, code);
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`Invalid ${label}.`, "INVALID_INPUT");
  }
  return value.trim();
}

function validHash(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function mapRow(row) {
  return Object.freeze({
    requestId: row.request_id,
    revision: Number(row.revision),
    eventCount: Number(row.event_count),
    headHash: row.head_hash,
    snapshotHash: row.snapshot_hash,
    checkpointHash: row.checkpoint_hash,
    status: row.status,
    attempts: Number(row.attempts),
    anchorId: row.anchor_id,
    anchoredAt: row.anchored_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditAnchorOutbox {
  constructor(options = {}) {
    const databasePath =
      options.databasePath ??
      "./data/balabase-recovery-audit-anchor-outbox.sqlite";

    if (typeof databasePath !== "string" || !databasePath.trim()) {
      fail("A database path is required.", "INVALID_DATABASE_PATH");
    }

    this.databasePath = databasePath === ":memory:"
      ? ":memory:"
      : path.resolve(databasePath);

    if (this.databasePath !== ":memory:") {
      mkdirSync(path.dirname(this.databasePath), { recursive: true });
    }

    this.database = new DatabaseSync(this.databasePath);
    this.closed = false;

    this.database.exec(`
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS recovery_audit_anchor_outbox (
        outbox_id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision > 0),
        event_count INTEGER NOT NULL CHECK(event_count > 0),
        head_hash TEXT NOT NULL,
        snapshot_hash TEXT NOT NULL,
        checkpoint_hash TEXT NOT NULL,
        status TEXT NOT NULL
          CHECK(status IN ('PENDING', 'ANCHORED')),
        attempts INTEGER NOT NULL DEFAULT 0,
        anchor_id TEXT,
        anchored_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(request_id, revision)
      );

      CREATE INDEX IF NOT EXISTS
      idx_recovery_audit_anchor_outbox_status
      ON recovery_audit_anchor_outbox(status, outbox_id);
    `);
  }

  ensureOpen() {
    if (this.closed) fail("Outbox is closed.", "STORE_CLOSED");
  }

  enqueue(input = {}) {
    this.ensureOpen();

    const requestId = required(input.requestId, "request ID");
    const revision = input.revision;
    const eventCount = input.eventCount;

    if (!Number.isSafeInteger(revision) || revision < 1) {
      fail("Invalid revision.", "INVALID_REVISION");
    }

    if (!Number.isSafeInteger(eventCount) || eventCount < 1) {
      fail("Invalid event count.", "INVALID_EVENT_COUNT");
    }

    for (const field of ["headHash", "snapshotHash", "checkpointHash"]) {
      if (!validHash(input[field])) {
        fail(`Invalid ${field}.`, "INVALID_HASH");
      }
    }

    const now = new Date().toISOString();

    this.database.prepare(`
      INSERT INTO recovery_audit_anchor_outbox (
        request_id, revision, event_count, head_hash,
        snapshot_hash, checkpoint_hash, status,
        created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
      ON CONFLICT(request_id, revision) DO NOTHING
    `).run(
      requestId,
      revision,
      eventCount,
      input.headHash,
      input.snapshotHash,
      input.checkpointHash,
      now,
      now
    );

    const row = this.database.prepare(`
      SELECT * FROM recovery_audit_anchor_outbox
      WHERE request_id = ? AND revision = ?
    `).get(requestId, revision);

    if (
      row.event_count !== eventCount ||
      row.head_hash !== input.headHash ||
      row.snapshot_hash !== input.snapshotHash ||
      row.checkpoint_hash !== input.checkpointHash
    ) {
      fail(
        "An existing outbox item cannot be replaced.",
        "OUTBOX_ITEM_CONFLICT"
      );
    }

    return mapRow(row);
  }

  listPending(limit = 100) {
    this.ensureOpen();

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      fail("Invalid pending limit.", "INVALID_LIMIT");
    }

    return this.database.prepare(`
      SELECT * FROM recovery_audit_anchor_outbox
      WHERE status = 'PENDING'
      ORDER BY outbox_id ASC
      LIMIT ?
    `).all(limit).map(mapRow);
  }

  listForRequest(requestId) {
    this.ensureOpen();

    const id = required(requestId, "request ID");

    return this.database.prepare(`
      SELECT * FROM recovery_audit_anchor_outbox
      WHERE request_id = ?
      ORDER BY revision ASC
    `).all(id).map(mapRow);
  }

  recordAttempt(requestId, revision, errorMessage = null) {
    this.ensureOpen();

    const id = required(requestId, "request ID");

    if (!Number.isSafeInteger(revision) || revision < 1) {
      fail("Invalid revision.", "INVALID_REVISION");
    }

    const message = errorMessage === null
      ? null
      : String(errorMessage).slice(0, 1000);

    const result = this.database.prepare(`
      UPDATE recovery_audit_anchor_outbox
      SET attempts = attempts + 1,
          last_error = ?,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND status = 'PENDING'
    `).run(message, new Date().toISOString(), id, revision);

    if (Number(result.changes) !== 1) {
      fail("Pending outbox item was not found.", "PENDING_ITEM_NOT_FOUND");
    }

    return true;
  }

  markAnchored(requestId, revision, receipt) {
    this.ensureOpen();

    const id = required(requestId, "request ID");

    if (!receipt || typeof receipt !== "object") {
      fail("An anchor receipt is required.", "INVALID_RECEIPT");
    }

    const anchorId = required(receipt.anchorId, "anchor ID");
    const anchoredAt = required(receipt.anchoredAt, "anchor timestamp");

    if (!Number.isFinite(Date.parse(anchoredAt))) {
      fail("Invalid anchor timestamp.", "INVALID_RECEIPT");
    }

    const result = this.database.prepare(`
      UPDATE recovery_audit_anchor_outbox
      SET status = 'ANCHORED',
          anchor_id = ?,
          anchored_at = ?,
          last_error = NULL,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND checkpoint_hash = ?
        AND snapshot_hash = ?
        AND status = 'PENDING'
    `).run(
      anchorId,
      anchoredAt,
      new Date().toISOString(),
      id,
      revision,
      receipt.checkpointHash,
      receipt.snapshotHash
    );

    if (Number(result.changes) !== 1) {
      fail(
        "The receipt does not match a pending checkpoint.",
        "ANCHOR_RECEIPT_MISMATCH"
      );
    }

    return this.database.prepare(`
      SELECT * FROM recovery_audit_anchor_outbox
      WHERE request_id = ? AND revision = ?
    `).get(id, revision)
      ? mapRow(this.database.prepare(`
          SELECT * FROM recovery_audit_anchor_outbox
          WHERE request_id = ? AND revision = ?
        `).get(id, revision))
      : null;
  }

  get(requestId, revision) {
    this.ensureOpen();

    const row = this.database.prepare(`
      SELECT * FROM recovery_audit_anchor_outbox
      WHERE request_id = ? AND revision = ?
    `).get(required(requestId, "request ID"), revision);

    return row ? mapRow(row) : null;
  }

  summary() {
    this.ensureOpen();

    const rows = this.database.prepare(`
      SELECT status, COUNT(*) AS count
      FROM recovery_audit_anchor_outbox
      GROUP BY status
    `).all();

    const counts = { pending: 0, anchored: 0 };

    for (const row of rows) {
      if (row.status === "PENDING") counts.pending = Number(row.count);
      if (row.status === "ANCHORED") counts.anchored = Number(row.count);
    }

    return Object.freeze({
      pending: counts.pending,
      anchored: counts.anchored,
      total: counts.pending + counts.anchored
    });
  }

  close() {
    if (this.closed) return { success: true, alreadyClosed: true };
    this.database.close();
    this.closed = true;
    return { success: true, alreadyClosed: false };
  }
}
