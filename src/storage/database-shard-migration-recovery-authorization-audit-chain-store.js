
/*
 * BALABASE PERSISTENT RECOVERY AUDIT CHAIN STORE
 * Version: 1.4.0
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

export class RecoveryAuditChainStoreError extends Error {
  constructor(message, code = "AUDIT_CHAIN_STORE_ERROR") {
    super(message);
    this.name = "RecoveryAuditChainStoreError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuditChainStoreError(message, code);
}

function text(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`Invalid ${name}.`, "INVALID_INPUT");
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

function digest(value) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditChainStore {
  constructor(options = {}) {
    const databasePath =
      options.databasePath ??
      "./data/balabase-recovery-audit-chains.sqlite";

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
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS recovery_audit_chain_snapshots (
        snapshot_id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision > 0),
        event_count INTEGER NOT NULL CHECK(event_count > 0),
        head_hash TEXT NOT NULL,
        snapshot_hash TEXT NOT NULL,
        chain_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(request_id, revision),
        UNIQUE(request_id, snapshot_hash)
      );

      CREATE INDEX IF NOT EXISTS
      idx_recovery_audit_chain_request
      ON recovery_audit_chain_snapshots(request_id, revision);
    `);
  }

  ensureOpen() {
    if (this.closed) {
      fail("The chain store is closed.", "STORE_CLOSED");
    }
  }

  saveSnapshot(chain) {
    this.ensureOpen();

    if (
      !chain ||
      chain.format !== "BALABASE_RECOVERY_AUDIT_CHAIN" ||
      chain.version !== 1 ||
      chain.algorithm !== "SHA-256" ||
      typeof chain.requestId !== "string" ||
      !chain.requestId.trim() ||
      !Array.isArray(chain.entries) ||
      chain.entries.length === 0 ||
      chain.eventCount !== chain.entries.length ||
      typeof chain.headHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(chain.headHash)
    ) {
      fail("The audit chain is invalid.", "INVALID_CHAIN");
    }

    const safeChain = canonical(chain);
    const chainJson = JSON.stringify(safeChain);
    const snapshotHash = digest(safeChain);
    const requestId = text(chain.requestId, "request ID");

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const latest = this.database.prepare(`
        SELECT *
        FROM recovery_audit_chain_snapshots
        WHERE request_id = ?
        ORDER BY revision DESC
        LIMIT 1
      `).get(requestId);

      if (latest) {
        if (latest.snapshot_hash === snapshotHash) {
          this.database.exec("COMMIT");
          return Object.freeze({
            saved: true,
            alreadyExists: true,
            requestId,
            revision: Number(latest.revision),
            snapshotHash,
            headHash: latest.head_hash
          });
        }

        const previous = JSON.parse(latest.chain_json);

        if (chain.entries.length <= previous.entries.length) {
          fail(
            "A new snapshot must extend the previous chain.",
            "CHAIN_REWRITE_REJECTED"
          );
        }

        for (let i = 0; i < previous.entries.length; i += 1) {
          if (
            chain.entries[i]?.hash !== previous.entries[i]?.hash ||
            chain.entries[i]?.eventHash !== previous.entries[i]?.eventHash
          ) {
            fail(
              "Previous audit entries cannot be rewritten.",
              "CHAIN_HISTORY_MISMATCH"
            );
          }
        }
      }

      const revision = latest ? Number(latest.revision) + 1 : 1;

      this.database.prepare(`
        INSERT INTO recovery_audit_chain_snapshots (
          request_id,
          revision,
          event_count,
          head_hash,
          snapshot_hash,
          chain_json,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        requestId,
        revision,
        chain.entries.length,
        chain.headHash,
        snapshotHash,
        chainJson,
        new Date().toISOString()
      );

      this.database.exec("COMMIT");

      return Object.freeze({
        saved: true,
        alreadyExists: false,
        requestId,
        revision,
        eventCount: chain.entries.length,
        snapshotHash,
        headHash: chain.headHash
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

    const id = text(requestId, "request ID");

    const row = this.database.prepare(`
      SELECT *
      FROM recovery_audit_chain_snapshots
      WHERE request_id = ?
      ORDER BY revision DESC
      LIMIT 1
    `).get(id);

    if (!row) return null;

    return Object.freeze({
      requestId: row.request_id,
      revision: Number(row.revision),
      eventCount: Number(row.event_count),
      headHash: row.head_hash,
      snapshotHash: row.snapshot_hash,
      chain: JSON.parse(row.chain_json),
      createdAt: row.created_at
    });
  }

  listSnapshots(requestId) {
    this.ensureOpen();

    const id = text(requestId, "request ID");

    return this.database.prepare(`
      SELECT
        request_id,
        revision,
        event_count,
        head_hash,
        snapshot_hash,
        created_at
      FROM recovery_audit_chain_snapshots
      WHERE request_id = ?
      ORDER BY revision ASC
    `).all(id).map(row => Object.freeze({
      requestId: row.request_id,
      revision: Number(row.revision),
      eventCount: Number(row.event_count),
      headHash: row.head_hash,
      snapshotHash: row.snapshot_hash,
      createdAt: row.created_at
    }));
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
