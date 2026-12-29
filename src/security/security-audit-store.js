/*
 * BALABASE SECURITY AUDIT STORE
 * Append-only authentication security events with a verifiable local hash chain.
 * Never accepts credentials or tokens.
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";

const ALLOWED_EVENTS = new Set([
  "auth.registration.succeeded",
  "auth.account.disabled",
  "auth.account.enabled",
  "auth.email_verified",
  "auth.login.succeeded",
  "auth.login.failed",
  "auth.logout.succeeded",
  "auth.mfa.enrollment.started",
  "auth.mfa.enrollment.completed",
  "auth.mfa.disabled",
  "auth.refresh.rotated",
  "auth.refresh.replay_detected",
  "auth.session.revoked",
  "auth.password_reset.completed",
  "auth.password_changed"
]);
const GENESIS_HASH = "GENESIS";

function hashEvent({ sequenceNumber, previousHash, eventId, eventType, userId, occurredAt, requestId, detailsJson }) {
  const canonical = JSON.stringify([
    sequenceNumber, previousHash, eventId, eventType, userId,
    occurredAt, requestId, detailsJson
  ]);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export class SQLiteSecurityAuditStore {
  constructor(databasePath = "./data/balabase-security-audit.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new TypeError("A security audit database path is required.");
    }
    const absolutePath = path.resolve(databasePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(absolutePath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS security_audit_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        user_id TEXT,
        occurred_at TEXT NOT NULL,
        request_id TEXT,
        details_json TEXT NOT NULL,
        sequence_number INTEGER,
        previous_hash TEXT,
        event_hash TEXT
      );
    `);

    // Upgrade pre-chain databases without discarding existing audit events.
    const columns = new Set(this.db.prepare("PRAGMA table_info(security_audit_events)").all().map(column => column.name));
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (!columns.has("sequence_number")) this.db.exec("ALTER TABLE security_audit_events ADD COLUMN sequence_number INTEGER");
      if (!columns.has("previous_hash")) this.db.exec("ALTER TABLE security_audit_events ADD COLUMN previous_hash TEXT");
      if (!columns.has("event_hash")) this.db.exec("ALTER TABLE security_audit_events ADD COLUMN event_hash TEXT");

      const pending = this.db.prepare("SELECT COUNT(*) AS count FROM security_audit_events WHERE sequence_number IS NULL OR previous_hash IS NULL OR event_hash IS NULL").get().count;
      if (pending > 0) {
        const legacyRows = this.db.prepare(`
          SELECT event_id, event_type, user_id, occurred_at, request_id, details_json
          FROM security_audit_events ORDER BY occurred_at ASC, event_id ASC
        `).all();
        const update = this.db.prepare(`
          UPDATE security_audit_events
          SET sequence_number = ?, previous_hash = ?, event_hash = ?
          WHERE event_id = ?
        `);
        let previousHash = GENESIS_HASH;
        let sequenceNumber = 0;
        for (const row of legacyRows) {
          sequenceNumber += 1;
          const eventHash = hashEvent({ sequenceNumber, previousHash, eventId: row.event_id, eventType: row.event_type, userId: row.user_id, occurredAt: row.occurred_at, requestId: row.request_id, detailsJson: row.details_json });
          update.run(sequenceNumber, previousHash, eventHash, row.event_id);
          previousHash = eventHash;
        }
      }
      this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_security_audit_sequence ON security_audit_events(sequence_number)");
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_security_audit_user_time ON security_audit_events(user_id, occurred_at)");
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_security_audit_type_time ON security_audit_events(event_type, occurred_at)");
      this.db.exec("COMMIT");
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      this.db.close();
      throw error;
    }
    try { chmodSync(absolutePath, 0o600); } catch {}
  }

  record({ eventType, userId = null, occurredAt = new Date().toISOString(), requestId = null, details = {} } = {}) {
    if (!ALLOWED_EVENTS.has(eventType)) throw new TypeError("Unsupported security audit event.");
    if (userId !== null && (typeof userId !== "string" || !userId.trim() || userId.length > 256)) {
      throw new TypeError("Invalid audit user ID.");
    }
    if (requestId !== null && (typeof requestId !== "string" || requestId.length > 128)) {
      throw new TypeError("Invalid audit request ID.");
    }
    if (typeof occurredAt !== "string" || !Number.isFinite(Date.parse(occurredAt))) throw new TypeError("Invalid audit timestamp.");
    if (!details || typeof details !== "object" || Array.isArray(details)) throw new TypeError("Audit details must be an object.");
    const safeDetails = {};
    for (const [key, value] of Object.entries(details)) {
      if (!["reason", "method", "sessionId", "factor"].includes(key)) {
        throw new TypeError("Audit details contain an unsupported field.");
      }
      if (typeof value !== "string" || value.length > 128) throw new TypeError("Invalid audit detail.");
      safeDetails[key] = value;
    }

    const event = {
      eventId: randomUUID(),
      eventType,
      userId,
      occurredAt: new Date(Date.parse(occurredAt)).toISOString(),
      requestId,
      detailsJson: JSON.stringify(safeDetails)
    };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const latest = this.db.prepare("SELECT sequence_number, event_hash FROM security_audit_events ORDER BY sequence_number DESC LIMIT 1").get();
      const sequenceNumber = (latest?.sequence_number || 0) + 1;
      const previousHash = latest?.event_hash || GENESIS_HASH;
      const eventHash = hashEvent({ sequenceNumber, previousHash, ...event });
      this.db.prepare(`
        INSERT INTO security_audit_events
          (event_id, event_type, user_id, occurred_at, request_id, details_json, sequence_number, previous_hash, event_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(event.eventId, event.eventType, event.userId, event.occurredAt, event.requestId, event.detailsJson, sequenceNumber, previousHash, eventHash);
      this.db.exec("COMMIT");
      return { eventId: event.eventId, occurredAt: event.occurredAt, sequenceNumber };
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  verifyIntegrity() {
    const rows = this.db.prepare(`
      SELECT event_id, event_type, user_id, occurred_at, request_id, details_json,
        sequence_number, previous_hash, event_hash
      FROM security_audit_events ORDER BY sequence_number ASC
    `).all();
    let expectedPreviousHash = GENESIS_HASH;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const expectedSequence = index + 1;
      if (row.sequence_number !== expectedSequence || row.previous_hash !== expectedPreviousHash) {
        return { valid: false, checkedEvents: index, firstInvalidSequence: expectedSequence };
      }
      const expectedHash = hashEvent({
        sequenceNumber: row.sequence_number,
        previousHash: row.previous_hash,
        eventId: row.event_id,
        eventType: row.event_type,
        userId: row.user_id,
        occurredAt: row.occurred_at,
        requestId: row.request_id,
        detailsJson: row.details_json
      });
      if (row.event_hash !== expectedHash) {
        return { valid: false, checkedEvents: index, firstInvalidSequence: expectedSequence };
      }
      expectedPreviousHash = row.event_hash;
    }
    return { valid: true, checkedEvents: rows.length, firstInvalidSequence: null };
  }

  getCheckpointAt(sequenceNumber) {
    if (!Number.isSafeInteger(sequenceNumber) || sequenceNumber < 1) {
      throw new TypeError("A positive audit sequence number is required.");
    }
    const row = this.db.prepare(
      "SELECT sequence_number, event_hash FROM security_audit_events WHERE sequence_number = ?"
    ).get(sequenceNumber);
    return row ? { sequenceNumber: row.sequence_number, eventHash: row.event_hash } : null;
  }

  getLatestCheckpoint() {
    const row = this.db.prepare(
      "SELECT sequence_number, event_hash FROM security_audit_events ORDER BY sequence_number DESC LIMIT 1"
    ).get();
    return row ? { sequenceNumber: row.sequence_number, eventHash: row.event_hash } : null;
  }

  listForUser(userId, limit = 50) {
    if (typeof userId !== "string" || !userId.trim()) throw new TypeError("A user ID is required.");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Audit limit must be between 1 and 100.");
    return this.db.prepare(`
      SELECT event_id AS eventId, event_type AS eventType, occurred_at AS occurredAt,
        request_id AS requestId, details_json AS detailsJson
      FROM security_audit_events WHERE user_id = ?
      ORDER BY sequence_number DESC LIMIT ?
    `).all(userId, limit).map(row => ({
      eventId: row.eventId,
      eventType: row.eventType,
      occurredAt: row.occurredAt,
      requestId: row.requestId,
      details: JSON.parse(row.detailsJson)
    }));
  }

  checkConnection() { return this.db.prepare("SELECT 1 AS connected").get()?.connected === 1; }
  close() { this.db.close(); }
}
