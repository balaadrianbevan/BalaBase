/*
 * BALABASE SQLITE COMMITTED-WRITE WATERMARK
 * Version: 1.0.0
 *
 * Stores a monotonically increasing commit sequence in the
 * same SQLite transaction as the application write.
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
    `);
  }

  recordCommittedWrite({ transactionId } = {}) {
    if (typeof transactionId !== "string" || !transactionId.trim() ||
        transactionId.length > 128) {
      throw new TypeError("A valid transaction ID is required.");
    }

    this.database.prepare(`
      UPDATE balabase_recovery_watermark
      SET committed_sequence = committed_sequence + 1,
          last_transaction_id = ?,
          committed_at = ?
      WHERE singleton_id = 1
    `).run(transactionId, new Date().toISOString());

    return this.read();
  }

  read() {
    const row = this.database.prepare(`
      SELECT committed_sequence, last_transaction_id, committed_at
      FROM balabase_recovery_watermark
      WHERE singleton_id = 1
    `).get();

    if (!row) {
      throw new Error("Committed-write watermark row is missing.");
    }

    return Object.freeze({
      sequence: row.committed_sequence,
      lastTransactionId: row.last_transaction_id ?? null,
      committedAt: row.committed_at ?? null
    });
  }
}
