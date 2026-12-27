
/*
 * BALABASE RECOVERY AUDIT ANCHOR OUTBOX
 * Durable Worker Claims and Lease Coordination
 * Version: 1.6.0
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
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
    workerId: row.worker_id ?? null,
    claimToken: row.claim_token ?? null,
    leaseUntil: row.lease_until ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditAnchorOutbox {
  constructor(options = {}) {
    const databasePath = options.databasePath ??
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

    this.clock = options.clock ?? (() => Date.now());
    if (typeof this.clock !== "function") {
      fail("A valid clock function is required.", "INVALID_CLOCK");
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
        worker_id TEXT,
        claim_token TEXT,
        lease_until INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(request_id, revision)
      );

      CREATE INDEX IF NOT EXISTS
        idx_recovery_audit_anchor_outbox_status
      ON recovery_audit_anchor_outbox(status, outbox_id);

      CREATE INDEX IF NOT EXISTS
        idx_recovery_audit_anchor_outbox_lease
      ON recovery_audit_anchor_outbox(status, lease_until);
    `);

    this.ensureLeaseColumns();
  }

  ensureLeaseColumns() {
    const columns = this.database.prepare(
      "PRAGMA table_info(recovery_audit_anchor_outbox)"
    ).all();

    const names = new Set(columns.map(column => column.name));

    const additions = [
      ["worker_id", "TEXT"],
      ["claim_token", "TEXT"],
      ["lease_until", "INTEGER"]
    ];

    for (const [name, type] of additions) {
      if (!names.has(name)) {
        this.database.exec(
          `ALTER TABLE recovery_audit_anchor_outbox ADD COLUMN ${name} ${type}`
        );
      }
    }
  }

  ensureOpen() {
    if (this.closed) {
      fail("Outbox is closed.", "STORE_CLOSED");
    }
  }

  now() {
    const value = this.clock();

    if (!Number.isSafeInteger(value) || value < 0) {
      fail("Clock returned an invalid timestamp.", "INVALID_CLOCK");
    }

    return value;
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

    for (const field of [
      "headHash",
      "snapshotHash",
      "checkpointHash"
    ]) {
      if (!validHash(input[field])) {
        fail(`Invalid ${field}.`, "INVALID_HASH");
      }
    }

    const now = new Date(this.now()).toISOString();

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

  claimPending(workerId, limit = 25, leaseMs = 30000) {
    this.ensureOpen();

    const worker = required(workerId, "worker ID");

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      fail("Invalid claim limit.", "INVALID_LIMIT");
    }

    if (
      !Number.isSafeInteger(leaseMs) ||
      leaseMs < 1000 ||
      leaseMs > 3600000
    ) {
      fail("Lease must be between 1 second and 1 hour.", "INVALID_LEASE");
    }

    const now = this.now();
    const leaseUntil = now + leaseMs;
    const claimed = [];

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const candidates = this.database.prepare(`
        SELECT request_id, revision
        FROM recovery_audit_anchor_outbox
        WHERE status = 'PENDING'
          AND (
            claim_token IS NULL
            OR lease_until IS NULL
            OR lease_until <= ?
          )
        ORDER BY outbox_id ASC
        LIMIT ?
      `).all(now, limit);

      const update = this.database.prepare(`
        UPDATE recovery_audit_anchor_outbox
        SET worker_id = ?,
            claim_token = ?,
            lease_until = ?,
            updated_at = ?
        WHERE request_id = ?
          AND revision = ?
          AND status = 'PENDING'
          AND (
            claim_token IS NULL
            OR lease_until IS NULL
            OR lease_until <= ?
          )
      `);

      for (const candidate of candidates) {
        const token = randomUUID();

        const result = update.run(
          worker,
          token,
          leaseUntil,
          new Date(now).toISOString(),
          candidate.request_id,
          candidate.revision,
          now
        );

        if (Number(result.changes) === 1) {
          const row = this.database.prepare(`
            SELECT * FROM recovery_audit_anchor_outbox
            WHERE request_id = ? AND revision = ?
          `).get(candidate.request_id, candidate.revision);

          claimed.push(mapRow(row));
        }
      }

      this.database.exec("COMMIT");
      return Object.freeze(claimed);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  renewClaim(requestId, revision, workerId, claimToken, leaseMs = 30000) {
    this.ensureOpen();

    const id = required(requestId, "request ID");
    const worker = required(workerId, "worker ID");
    const token = required(claimToken, "claim token");

    if (!Number.isSafeInteger(revision) || revision < 1) {
      fail("Invalid revision.", "INVALID_REVISION");
    }

    if (
      !Number.isSafeInteger(leaseMs) ||
      leaseMs < 1000 ||
      leaseMs > 3600000
    ) {
      fail("Invalid lease duration.", "INVALID_LEASE");
    }

    const now = this.now();
    const nextExpiry = now + leaseMs;

    const result = this.database.prepare(`
      UPDATE recovery_audit_anchor_outbox
      SET lease_until = ?,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND status = 'PENDING'
        AND worker_id = ?
        AND claim_token = ?
        AND lease_until > ?
    `).run(
      nextExpiry,
      new Date(now).toISOString(),
      id,
      revision,
      worker,
      token,
      now
    );

    if (Number(result.changes) !== 1) {
      fail("Claim is missing, expired, or owned by another worker.",
        "CLAIM_NOT_OWNED");
    }

    return Object.freeze({
      requestId: id,
      revision,
      workerId: worker,
      leaseUntil: nextExpiry
    });
  }

  releaseClaim(requestId, revision, workerId, claimToken) {
    this.ensureOpen();

    const result = this.database.prepare(`
      UPDATE recovery_audit_anchor_outbox
      SET worker_id = NULL,
          claim_token = NULL,
          lease_until = NULL,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND status = 'PENDING'
        AND worker_id = ?
        AND claim_token = ?
    `).run(
      new Date(this.now()).toISOString(),
      required(requestId, "request ID"),
      revision,
      required(workerId, "worker ID"),
      required(claimToken, "claim token")
    );

    return Number(result.changes) === 1;
  }

  recordAttempt(requestId, revision, errorMessage = null) {
    this.ensureOpen();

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
    `).run(
      message,
      new Date(this.now()).toISOString(),
      required(requestId, "request ID"),
      revision
    );

    if (Number(result.changes) !== 1) {
      fail("Pending outbox item was not found.", "PENDING_ITEM_NOT_FOUND");
    }

    return true;
  }

  recordAttemptWithClaim(
    requestId,
    revision,
    workerId,
    claimToken,
    errorMessage = null
  ) {
    this.ensureOpen();

    const now = this.now();
    const message = errorMessage === null
      ? null
      : String(errorMessage).slice(0, 1000);

    const result = this.database.prepare(`
      UPDATE recovery_audit_anchor_outbox
      SET attempts = attempts + 1,
          last_error = ?,
          worker_id = NULL,
          claim_token = NULL,
          lease_until = NULL,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND status = 'PENDING'
        AND worker_id = ?
        AND claim_token = ?
        AND lease_until > ?
    `).run(
      message,
      new Date(now).toISOString(),
      required(requestId, "request ID"),
      revision,
      required(workerId, "worker ID"),
      required(claimToken, "claim token"),
      now
    );

    if (Number(result.changes) !== 1) {
      fail("Claim is missing, expired, or no longer owned.",
        "CLAIM_NOT_OWNED");
    }

    return true;
  }

  markAnchored(requestId, revision, receipt) {
    this.ensureOpen();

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
          worker_id = NULL,
          claim_token = NULL,
          lease_until = NULL,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND checkpoint_hash = ?
        AND snapshot_hash = ?
        AND status = 'PENDING'
    `).run(
      anchorId,
      anchoredAt,
      new Date(this.now()).toISOString(),
      required(requestId, "request ID"),
      revision,
      receipt.checkpointHash,
      receipt.snapshotHash
    );

    if (Number(result.changes) !== 1) {
      fail("Receipt does not match a pending checkpoint.",
        "ANCHOR_RECEIPT_MISMATCH");
    }

    return this.get(requestId, revision);
  }

  markAnchoredWithClaim(requestId, revision, workerId, claimToken, receipt) {
    this.ensureOpen();

    if (!receipt || typeof receipt !== "object") {
      fail("An anchor receipt is required.", "INVALID_RECEIPT");
    }

    const now = this.now();
    const anchorId = required(receipt.anchorId, "anchor ID");
    const anchoredAt = required(receipt.anchoredAt, "anchor timestamp");

    if (!Number.isFinite(Date.parse(anchoredAt))) {
      fail("Invalid anchor timestamp.", "INVALID_RECEIPT");
    }

    if (
      receipt.requestId !== requestId ||
      receipt.revision !== revision
    ) {
      fail("Receipt identity does not match the claim.",
        "ANCHOR_RECEIPT_MISMATCH");
    }

    const result = this.database.prepare(`
      UPDATE recovery_audit_anchor_outbox
      SET status = 'ANCHORED',
          anchor_id = ?,
          anchored_at = ?,
          last_error = NULL,
          worker_id = NULL,
          claim_token = NULL,
          lease_until = NULL,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND checkpoint_hash = ?
        AND snapshot_hash = ?
        AND status = 'PENDING'
        AND worker_id = ?
        AND claim_token = ?
        AND lease_until > ?
    `).run(
      anchorId,
      anchoredAt,
      new Date(now).toISOString(),
      requestId,
      revision,
      receipt.checkpointHash,
      receipt.snapshotHash,
      workerId,
      claimToken,
      now
    );

    if (Number(result.changes) !== 1) {
      fail("Claim expired or receipt does not match.",
        "CLAIM_NOT_OWNED");
    }

    return this.get(requestId, revision);
  }

  get(requestId, revision) {
    this.ensureOpen();

    const row = this.database.prepare(`
      SELECT * FROM recovery_audit_anchor_outbox
      WHERE request_id = ? AND revision = ?
    `).get(
      required(requestId, "request ID"),
      revision
    );

    return row ? mapRow(row) : null;
  }

  listForRequest(requestId) {
    this.ensureOpen();

    return this.database.prepare(`
      SELECT * FROM recovery_audit_anchor_outbox
      WHERE request_id = ?
      ORDER BY revision ASC
    `).all(required(requestId, "request ID")).map(mapRow);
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

    const activeClaims = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM recovery_audit_anchor_outbox
      WHERE status = 'PENDING'
        AND claim_token IS NOT NULL
        AND lease_until > ?
    `).get(this.now());

    return Object.freeze({
      pending: counts.pending,
      anchored: counts.anchored,
      activeClaims: Number(activeClaims.count),
      total: counts.pending + counts.anchored
    });
  }

  close() {
    if (this.closed) {
      return { success: true, alreadyClosed: true };
    }

    this.database.close();
    this.closed = true;
    return { success: true, alreadyClosed: false };
  }
}
