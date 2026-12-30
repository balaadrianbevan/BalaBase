/*
 * BALABASE SQLITE COMMITTED-WRITE WATERMARK
 * Records monotonically increasing committed transaction sequence numbers.
 * The caller must update it before COMMIT on the same SQLite connection.
 * FOR THE GLORY OF YAHUAH
 */
export class SQLiteCommittedWriteWatermark {
  constructor(database, options = {}) {
    if (!database || typeof database.exec !== "function" ||
        typeof database.prepare !== "function") {
      throw new TypeError("A connected SQLite database is required.");
    }
    this.database = database;
    this.clock = options.clock ?? (() => new Date());
    if (typeof this.clock !== "function") throw new TypeError("A watermark clock is required.");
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
    const committedAt = this.clock();
    if (!(committedAt instanceof Date) || !Number.isFinite(committedAt.getTime())) {
      throw new TypeError("The watermark clock returned an invalid date.");
    }
    const result = this.database.prepare(`
      UPDATE balabase_recovery_watermark
      SET committed_sequence = committed_sequence + 1,
          last_transaction_id = ?,
          committed_at = ?
      WHERE singleton_id = 1
    `).run(transactionId, committedAt.toISOString());
    if (result.changes !== 1) throw new Error("Committed-write watermark row is missing.");
    return this.read();
  }

  read() {
    const row = this.database.prepare(`
      SELECT committed_sequence, last_transaction_id, committed_at
      FROM balabase_recovery_watermark
      WHERE singleton_id = 1
    `).get();
    if (!row || !Number.isSafeInteger(row.committed_sequence) || row.committed_sequence < 0) {
      throw new Error("Committed-write watermark row is missing or invalid.");
    }
    return Object.freeze({
      sequence: row.committed_sequence,
      lastTransactionId: row.last_transaction_id ?? null,
      committedAt: row.committed_at ?? null
    });
  }
}
