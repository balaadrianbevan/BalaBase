
/*
 * BALABASE RECOVERY AUDIT CHECKPOINT STORE
 * Version: 1.4.0
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

export class RecoveryAuditCheckpointStoreError extends Error {
  constructor(message, code = "CHECKPOINT_STORE_ERROR") {
    super(message);
    this.name = "RecoveryAuditCheckpointStoreError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuditCheckpointStoreError(message, code);
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`Invalid ${label}.`, "INVALID_INPUT");
  }
  return value.trim();
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);

  if (value && typeof value === "object") {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) {
        fail("Undefined values are not supported.", "INVALID_VALUE");
      }
      result[key] = canonical(value[key]);
    }
    return result;
  }

  if (
    typeof value === "function" ||
    typeof value === "symbol" ||
    typeof value === "bigint"
  ) {
    fail("Unsupported value.", "INVALID_VALUE");
  }

  return value;
}

function hash(value) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

function safeEqual(left, right) {
  if (
    typeof left !== "string" ||
    typeof right !== "string" ||
    !/^[a-f0-9]{64}$/.test(left) ||
    !/^[a-f0-9]{64}$/.test(right)
  ) {
    return false;
  }

  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");

  return a.length === b.length && timingSafeEqual(a, b);
}

function mapRow(row) {
  return Object.freeze({
    requestId: row.request_id,
    revision: Number(row.revision),
    eventCount: Number(row.event_count),
    headHash: row.head_hash,
    snapshotHash: row.snapshot_hash,
    previousCheckpointHash: row.previous_checkpoint_hash,
    checkpointHash: row.checkpoint_hash,
    createdAt: row.created_at
  });
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditCheckpointStore {
  constructor(options = {}) {
    const databasePath =
      options.databasePath ??
      "./data/balabase-recovery-audit-checkpoints.sqlite";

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

      CREATE TABLE IF NOT EXISTS recovery_audit_checkpoints (
        checkpoint_id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision > 0),
        event_count INTEGER NOT NULL CHECK(event_count > 0),
        head_hash TEXT NOT NULL,
        snapshot_hash TEXT NOT NULL,
        previous_checkpoint_hash TEXT NOT NULL,
        checkpoint_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(request_id, revision),
        UNIQUE(request_id, checkpoint_hash)
      );

      CREATE INDEX IF NOT EXISTS
      idx_recovery_audit_checkpoints_request
      ON recovery_audit_checkpoints(request_id, revision);
    `);
  }

  ensureOpen() {
    if (this.closed) {
      fail("The checkpoint store is closed.", "STORE_CLOSED");
    }
  }

  recordCheckpoint(input = {}) {
    this.ensureOpen();

    const requestId = required(input.requestId, "request ID");
    const revision = input.revision;
    const eventCount = input.eventCount;
    const headHash = input.headHash;
    const snapshotHash = input.snapshotHash;

    if (!Number.isSafeInteger(revision) || revision < 1) {
      fail("Invalid snapshot revision.", "INVALID_REVISION");
    }

    if (!Number.isSafeInteger(eventCount) || eventCount < 1) {
      fail("Invalid event count.", "INVALID_EVENT_COUNT");
    }

    if (
      !/^[a-f0-9]{64}$/.test(headHash ?? "") ||
      !/^[a-f0-9]{64}$/.test(snapshotHash ?? "")
    ) {
      fail("Invalid snapshot hash values.", "INVALID_HASH");
    }

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const latest = this.database.prepare(`
        SELECT *
        FROM recovery_audit_checkpoints
        WHERE request_id = ?
        ORDER BY revision DESC
        LIMIT 1
      `).get(requestId);

      if (latest) {
        if (Number(latest.revision) === revision) {
          if (
            latest.snapshot_hash === snapshotHash &&
            latest.head_hash === headHash &&
            Number(latest.event_count) === eventCount
          ) {
            this.database.exec("COMMIT");
            return Object.freeze({
              ...mapRow(latest),
              alreadyExists: true
            });
          }

          fail(
            "A checkpoint revision cannot be replaced.",
            "CHECKPOINT_REWRITE_REJECTED"
          );
        }

        if (revision !== Number(latest.revision) + 1) {
          fail(
            "Checkpoint revisions must be consecutive.",
            "CHECKPOINT_REVISION_MISMATCH"
          );
        }
      } else if (revision !== 1) {
        fail(
          "The first checkpoint must have revision one.",
          "INITIAL_REVISION_INVALID"
        );
      }

      const previousCheckpointHash =
        latest?.checkpoint_hash ?? "GENESIS";

      const payload = {
        requestId,
        revision,
        eventCount,
        headHash,
        snapshotHash,
        previousCheckpointHash
      };

      const checkpointHash = hash(payload);
      const createdAt = new Date().toISOString();

      this.database.prepare(`
        INSERT INTO recovery_audit_checkpoints (
          request_id,
          revision,
          event_count,
          head_hash,
          snapshot_hash,
          previous_checkpoint_hash,
          checkpoint_hash,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        requestId,
        revision,
        eventCount,
        headHash,
        snapshotHash,
        previousCheckpointHash,
        checkpointHash,
        createdAt
      );

      this.database.exec("COMMIT");

      return Object.freeze({
        ...payload,
        checkpointHash,
        createdAt,
        alreadyExists: false
      });
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {}

      throw error;
    }
  }

  getLatest(requestId) {
    this.ensureOpen();

    const id = required(requestId, "request ID");

    const row = this.database.prepare(`
      SELECT *
      FROM recovery_audit_checkpoints
      WHERE request_id = ?
      ORDER BY revision DESC
      LIMIT 1
    `).get(id);

    return row ? mapRow(row) : null;
  }

  verify(requestId) {
    this.ensureOpen();

    const id = required(requestId, "request ID");

    const rows = this.database.prepare(`
      SELECT *
      FROM recovery_audit_checkpoints
      WHERE request_id = ?
      ORDER BY revision ASC
    `).all(id);

    if (rows.length === 0) {
      return Object.freeze({
        valid: false,
        reason: "CHECKPOINTS_NOT_FOUND"
      });
    }

    let previousHash = "GENESIS";

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];

      const payload = {
        requestId: row.request_id,
        revision: Number(row.revision),
        eventCount: Number(row.event_count),
        headHash: row.head_hash,
        snapshotHash: row.snapshot_hash,
        previousCheckpointHash: previousHash
      };

      if (
        Number(row.revision) !== index + 1 ||
        row.previous_checkpoint_hash !== previousHash ||
        !safeEqual(hash(payload), row.checkpoint_hash)
      ) {
        return Object.freeze({
          valid: false,
          reason: "CHECKPOINT_CHAIN_INVALID",
          failedRevision: Number(row.revision)
        });
      }

      previousHash = row.checkpoint_hash;
    }

    const latest = mapRow(rows.at(-1));

    return Object.freeze({
      valid: true,
      reason: "CHECKPOINT_CHAIN_VALID",
      checkpointCount: rows.length,
      latest,
      readOnly: true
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
