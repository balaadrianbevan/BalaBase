
/*
 * BALABASE AUDIT ANCHOR RETRY STORE
 * Durable Retry Schedule and Worker Claims
 * Version: 1.7.0
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22+
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

export class AuditAnchorRetryStoreError extends Error {
  constructor(message, code = "RETRY_STORE_ERROR") {
    super(message);
    this.name = "AuditAnchorRetryStoreError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new AuditAnchorRetryStoreError(message, code);
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`Invalid ${label}.`, "INVALID_INPUT");
  }
  return value.trim();
}

function validRevision(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function mapRow(row) {
  return Object.freeze({
    requestId: row.request_id,
    revision: Number(row.revision),
    status: row.status,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    nextAttemptAt: Number(row.next_attempt_at),
    lastError: row.last_error,
    workerId: row.worker_id ?? null,
    claimToken: row.claim_token ?? null,
    leaseUntil: row.lease_until === null
      ? null
      : Number(row.lease_until),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

export class DatabaseShardMigrationAuditAnchorRetryStore {
  constructor(options = {}) {
    const databasePath = options.databasePath ??
      "./data/balabase-audit-anchor-retries.sqlite";

    if (
      typeof databasePath !== "string" ||
      !databasePath.trim()
    ) {
      fail("A database path is required.", "INVALID_DATABASE_PATH");
    }

    this.databasePath = databasePath === ":memory:"
      ? ":memory:"
      : path.resolve(databasePath);

    if (this.databasePath !== ":memory:") {
      mkdirSync(path.dirname(this.databasePath), {
        recursive: true
      });
    }

    this.clock = options.clock ?? (() => Date.now());

    if (typeof this.clock !== "function") {
      fail("A valid clock function is required.", "INVALID_CLOCK");
    }

    this.database = new DatabaseSync(this.databasePath);
    this.closed = false;

    this.database.exec(`
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS audit_anchor_retry_schedule (
        request_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision > 0),

        status TEXT NOT NULL CHECK(
          status IN (
            'SCHEDULED',
            'CLAIMED',
            'EXHAUSTED',
            'COMPLETED',
            'CANCELLED'
          )
        ),

        attempts INTEGER NOT NULL DEFAULT 0
          CHECK(attempts >= 0),

        max_attempts INTEGER NOT NULL
          CHECK(max_attempts > 0),

        next_attempt_at INTEGER NOT NULL
          CHECK(next_attempt_at >= 0),

        last_error TEXT,

        worker_id TEXT,
        claim_token TEXT,
        lease_until INTEGER,

        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,

        PRIMARY KEY(request_id, revision)
      );

      CREATE INDEX IF NOT EXISTS
        idx_audit_anchor_retry_due
      ON audit_anchor_retry_schedule(
        status,
        next_attempt_at,
        lease_until
      );
    `);
  }

  ensureOpen() {
    if (this.closed) {
      fail("Retry store is closed.", "STORE_CLOSED");
    }
  }

  now() {
    const value = this.clock();

    if (!Number.isSafeInteger(value) || value < 0) {
      fail("Clock returned an invalid timestamp.", "INVALID_CLOCK");
    }

    return value;
  }

  create(input = {}) {
    this.ensureOpen();

    const requestId = required(input.requestId, "request ID");
    const revision = input.revision;
    const maxAttempts = input.maxAttempts ?? 5;
    const nextAttemptAt = input.nextAttemptAt ?? this.now();

    if (!validRevision(revision)) {
      fail("Invalid revision.", "INVALID_REVISION");
    }

    if (
      !Number.isSafeInteger(maxAttempts) ||
      maxAttempts < 1 ||
      maxAttempts > 100
    ) {
      fail("Invalid maximum attempts.", "INVALID_MAX_ATTEMPTS");
    }

    if (
      !Number.isSafeInteger(nextAttemptAt) ||
      nextAttemptAt < 0
    ) {
      fail("Invalid next-attempt timestamp.", "INVALID_TIMESTAMP");
    }

    const now = this.now();
    const timestamp = new Date(now).toISOString();

    this.database.prepare(`
      INSERT INTO audit_anchor_retry_schedule (
        request_id,
        revision,
        status,
        attempts,
        max_attempts,
        next_attempt_at,
        created_at,
        updated_at
      )
      VALUES (?, ?, 'SCHEDULED', 0, ?, ?, ?, ?)
      ON CONFLICT(request_id, revision) DO NOTHING
    `).run(
      requestId,
      revision,
      maxAttempts,
      nextAttemptAt,
      timestamp,
      timestamp
    );

    return this.get(requestId, revision);
  }

  get(requestId, revision) {
    this.ensureOpen();

    if (!validRevision(revision)) {
      fail("Invalid revision.", "INVALID_REVISION");
    }

    const row = this.database.prepare(`
      SELECT *
      FROM audit_anchor_retry_schedule
      WHERE request_id = ? AND revision = ?
    `).get(
      required(requestId, "request ID"),
      revision
    );

    return row ? mapRow(row) : null;
  }

  list(status = null, limit = 100) {
    this.ensureOpen();

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 1000
    ) {
      fail("Invalid list limit.", "INVALID_LIMIT");
    }

    if (
      status !== null &&
      ![
        "SCHEDULED",
        "CLAIMED",
        "EXHAUSTED",
        "COMPLETED",
        "CANCELLED"
      ].includes(status)
    ) {
      fail("Invalid retry status.", "INVALID_STATUS");
    }

    const rows = status === null
      ? this.database.prepare(`
          SELECT *
          FROM audit_anchor_retry_schedule
          ORDER BY created_at ASC
          LIMIT ?
        `).all(limit)
      : this.database.prepare(`
          SELECT *
          FROM audit_anchor_retry_schedule
          WHERE status = ?
          ORDER BY next_attempt_at ASC
          LIMIT ?
        `).all(status, limit);

    return Object.freeze(rows.map(mapRow));
  }

  claimDue(workerId, limit = 25, leaseMs = 30000) {
    this.ensureOpen();

    const worker = required(workerId, "worker ID");

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      fail("Invalid claim limit.", "INVALID_LIMIT");
    }

    if (
      !Number.isSafeInteger(leaseMs) ||
      leaseMs < 1000 ||
      leaseMs > 3600000
    ) {
      fail("Lease must be between 1 second and 1 hour.",
        "INVALID_LEASE");
    }

    const now = this.now();
    const leaseUntil = now + leaseMs;
    const timestamp = new Date(now).toISOString();
    const claimed = [];

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const candidates = this.database.prepare(`
        SELECT request_id, revision
        FROM audit_anchor_retry_schedule
        WHERE (
          status = 'SCHEDULED'
          AND next_attempt_at <= ?
        )
        OR (
          status = 'CLAIMED'
          AND lease_until IS NOT NULL
          AND lease_until <= ?
        )
        ORDER BY next_attempt_at ASC
        LIMIT ?
      `).all(now, now, limit);

      const update = this.database.prepare(`
        UPDATE audit_anchor_retry_schedule
        SET status = 'CLAIMED',
            worker_id = ?,
            claim_token = ?,
            lease_until = ?,
            updated_at = ?
        WHERE request_id = ?
          AND revision = ?
          AND (
            (
              status = 'SCHEDULED'
              AND next_attempt_at <= ?
            )
            OR (
              status = 'CLAIMED'
              AND lease_until IS NOT NULL
              AND lease_until <= ?
            )
          )
      `);

      for (const candidate of candidates) {
        const token = randomUUID();

        const result = update.run(
          worker,
          token,
          leaseUntil,
          timestamp,
          candidate.request_id,
          candidate.revision,
          now,
          now
        );

        if (Number(result.changes) === 1) {
          const row = this.database.prepare(`
            SELECT *
            FROM audit_anchor_retry_schedule
            WHERE request_id = ? AND revision = ?
          `).get(
            candidate.request_id,
            candidate.revision
          );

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

  renewClaim(
    requestId,
    revision,
    workerId,
    claimToken,
    leaseMs = 30000
  ) {
    this.ensureOpen();

    if (!validRevision(revision)) {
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
      UPDATE audit_anchor_retry_schedule
      SET lease_until = ?,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND status = 'CLAIMED'
        AND worker_id = ?
        AND claim_token = ?
        AND lease_until > ?
    `).run(
      nextExpiry,
      new Date(now).toISOString(),
      required(requestId, "request ID"),
      revision,
      required(workerId, "worker ID"),
      required(claimToken, "claim token"),
      now
    );

    if (Number(result.changes) !== 1) {
      fail("Claim is missing, expired, or not owned.",
        "CLAIM_NOT_OWNED");
    }

    return Object.freeze({
      requestId,
      revision,
      workerId,
      leaseUntil: nextExpiry
    });
  }

  recordFailureWithClaim(input = {}) {
    this.ensureOpen();

    const {
      requestId,
      revision,
      workerId,
      claimToken,
      nextAttemptAt,
      errorMessage
    } = input;

    if (!validRevision(revision)) {
      fail("Invalid revision.", "INVALID_REVISION");
    }

    if (
      !Number.isSafeInteger(nextAttemptAt) ||
      nextAttemptAt < 0
    ) {
      fail("Invalid next-attempt timestamp.", "INVALID_TIMESTAMP");
    }

    const now = this.now();
    const current = this.get(requestId, revision);

    if (!current) {
      fail("Retry schedule was not found.", "RETRY_NOT_FOUND");
    }

    const nextAttempts = current.attempts + 1;
    const exhausted = nextAttempts >= current.maxAttempts;
    const message = errorMessage === null ||
      errorMessage === undefined
      ? "Unspecified retry failure."
      : String(errorMessage).slice(0, 1000);

    const result = this.database.prepare(`
      UPDATE audit_anchor_retry_schedule
      SET attempts = ?,
          status = ?,
          next_attempt_at = ?,
          last_error = ?,
          worker_id = NULL,
          claim_token = NULL,
          lease_until = NULL,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND status = 'CLAIMED'
        AND worker_id = ?
        AND claim_token = ?
        AND lease_until > ?
    `).run(
      nextAttempts,
      exhausted ? "EXHAUSTED" : "SCHEDULED",
      nextAttemptAt,
      message,
      new Date(now).toISOString(),
      required(requestId, "request ID"),
      revision,
      required(workerId, "worker ID"),
      required(claimToken, "claim token"),
      now
    );

    if (Number(result.changes) !== 1) {
      fail("Claim expired or is no longer owned.",
        "CLAIM_NOT_OWNED");
    }

    return this.get(requestId, revision);
  }

  completeWithClaim(
    requestId,
    revision,
    workerId,
    claimToken
  ) {
    this.ensureOpen();

    if (!validRevision(revision)) {
      fail("Invalid revision.", "INVALID_REVISION");
    }

    const now = this.now();

    const result = this.database.prepare(`
      UPDATE audit_anchor_retry_schedule
      SET status = 'COMPLETED',
          last_error = NULL,
          worker_id = NULL,
          claim_token = NULL,
          lease_until = NULL,
          updated_at = ?
      WHERE request_id = ?
        AND revision = ?
        AND status = 'CLAIMED'
        AND worker_id = ?
        AND claim_token = ?
        AND lease_until > ?
    `).run(
      new Date(now).toISOString(),
      required(requestId, "request ID"),
      revision,
      required(workerId, "worker ID"),
      required(claimToken, "claim token"),
      now
    );

    if (Number(result.changes) !== 1) {
      fail("Claim expired or is no longer owned.",
        "CLAIM_NOT_OWNED");
    }

    return this.get(requestId, revision);
  }

  close() {
    if (this.closed) return;

    this.database.close();
    this.closed = true;
  }
}
