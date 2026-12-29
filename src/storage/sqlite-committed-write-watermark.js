/*
 * BALABASE SQLITE COMMITTED-WRITE WATERMARK
 * Version: 1.1.0
 *
 * Stores an ordered, durable event for every committed application write.
 * The event row and latest watermark must be written in the caller's
 * transaction with the application mutation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class SQLiteCommittedWriteWatermark {
  constructor(database) {
    if (!database || typeof database.exec !== "function" ||
        typeof database.prepare !== "function") {
      throw new TypeError("A connected SQLite database is required.");
    }

    this.database = database;
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS balabase_recovery_watermark (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        committed_sequence INTEGER NOT NULL CHECK (committed_sequence >= 0),
        last_transaction_id TEXT,
        committed_at TEXT
      );

      INSERT OR IGNORE INTO balabase_recovery_watermark (
        singleton_id, committed_sequence, last_transaction_id, committed_at
      ) VALUES (1, 0, NULL, NULL);

      CREATE TABLE IF NOT EXISTS balabase_recovery_write_history_state (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        complete_from_sequence INTEGER NOT NULL CHECK (complete_from_sequence >= 0),
        history_version INTEGER NOT NULL CHECK (history_version = 1)
      );

      CREATE TABLE IF NOT EXISTS balabase_recovery_write_events (
        committed_sequence INTEGER PRIMARY KEY CHECK (committed_sequence > 0),
        transaction_id TEXT NOT NULL UNIQUE,
        committed_at TEXT NOT NULL
      );

      INSERT OR IGNORE INTO balabase_recovery_write_history_state (
        singleton_id, complete_from_sequence, history_version
      )
      SELECT 1, committed_sequence, 1
      FROM balabase_recovery_watermark
      WHERE singleton_id = 1;
    `);
  }

  recordCommittedWrite({ transactionId } = {}) {
    if (typeof transactionId !== "string" || !transactionId.trim() ||
        transactionId.length > 128) {
      throw new TypeError("A valid transaction ID is required.");
    }

    const committedAt = new Date().toISOString();
    const update = this.database.prepare(`
      UPDATE balabase_recovery_watermark
      SET committed_sequence = committed_sequence + 1,
          last_transaction_id = ?,
          committed_at = ?
      WHERE singleton_id = 1
      RETURNING committed_sequence
    `).get(transactionId, committedAt);

    if (!update || !Number.isSafeInteger(update.committed_sequence) ||
        update.committed_sequence < 1) {
      throw new Error("Committed-write watermark could not be advanced.");
    }

    this.database.prepare(`
      INSERT INTO balabase_recovery_write_events (
        committed_sequence, transaction_id, committed_at
      ) VALUES (?, ?, ?)
    `).run(update.committed_sequence, transactionId, committedAt);

    return this.read();
  }

  read() {
    const row = this.database.prepare(`
      SELECT committed_sequence, last_transaction_id, committed_at
      FROM balabase_recovery_watermark
      WHERE singleton_id = 1
    `).get();
    const history = this.database.prepare(`
      SELECT complete_from_sequence, history_version
      FROM balabase_recovery_write_history_state
      WHERE singleton_id = 1
    `).get();

    if (!row || !history) {
      throw new Error("Committed-write watermark or history state is missing.");
    }
    if (!Number.isSafeInteger(row.committed_sequence) ||
        row.committed_sequence < 0 ||
        !Number.isSafeInteger(history.complete_from_sequence) ||
        history.complete_from_sequence < 0 ||
        history.complete_from_sequence > row.committed_sequence ||
        history.history_version !== 1) {
      throw new Error("Committed-write watermark history state is invalid.");
    }

    return Object.freeze({
      sequence: row.committed_sequence,
      lastTransactionId: row.last_transaction_id ?? null,
      committedAt: row.committed_at ?? null,
      historyCompleteFromSequence: history.complete_from_sequence,
      historyVersion: history.history_version
    });
  }

  readFirstCommittedWriteAfter(sequence) {
    if (!Number.isSafeInteger(sequence) || sequence < 0) {
      throw new TypeError("A non-negative backup watermark sequence is required.");
    }

    const state = this.read();
    if (sequence < state.historyCompleteFromSequence) {
      return Object.freeze({
        complete: false,
        reason: "backup_predates_complete_write_history",
        firstWrite: null,
        eventCount: null
      });
    }

    const expectedCount = state.sequence - sequence;
    if (expectedCount < 0) {
      throw new RangeError("Backup watermark is ahead of the live database.");
    }
    if (expectedCount === 0) {
      return Object.freeze({
        complete: true,
        reason: null,
        firstWrite: null,
        eventCount: 0
      });
    }

    const coverage = this.database.prepare(`
      SELECT COUNT(*) AS event_count,
             MIN(committed_sequence) AS first_sequence,
             MAX(committed_sequence) AS last_sequence
      FROM balabase_recovery_write_events
      WHERE committed_sequence > ?
    `).get(sequence);

    if (Number(coverage.event_count) !== expectedCount ||
        Number(coverage.first_sequence) !== sequence + 1 ||
        Number(coverage.last_sequence) !== state.sequence) {
      return Object.freeze({
        complete: false,
        reason: "write_history_has_a_sequence_gap",
        firstWrite: null,
        eventCount: Number(coverage.event_count)
      });
    }

    const first = this.database.prepare(`
      SELECT committed_sequence, transaction_id, committed_at
      FROM balabase_recovery_write_events
      WHERE committed_sequence = ?
    `).get(sequence + 1);

    if (!first || typeof first.transaction_id !== "string" ||
        !Number.isFinite(Date.parse(first.committed_at))) {
      return Object.freeze({
        complete: false,
        reason: "first_unbacked_write_event_is_invalid",
        firstWrite: null,
        eventCount: expectedCount
      });
    }

    return Object.freeze({
      complete: true,
      reason: null,
      firstWrite: Object.freeze({
        sequence: first.committed_sequence,
        transactionId: first.transaction_id,
        committedAt: first.committed_at
      }),
      eventCount: expectedCount
    });
  }
}
