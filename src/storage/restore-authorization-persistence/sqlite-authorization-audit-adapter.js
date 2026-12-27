/*
 * BALABASE SQLITE AUTHORIZATION AUDIT ADAPTER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";
import { AuthorizationSQLiteTransaction } from "./authorization-sqlite-transaction.js";

export class SQLiteAuthorizationAuditAdapter {
  constructor(options = {}) {
    if (!options.database) {
      throw new TypeError("database is required");
    }

    this.database = options.database;
    this.transaction = new AuthorizationSQLiteTransaction(
      options.database
    );
  }

  async append(event = {}) {
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw new TypeError("Audit event must be an object");
    }

    if (!Number.isSafeInteger(event.recordedAt)) {
      throw new TypeError("Audit recordedAt is required");
    }

    const eventJson = JSON.stringify(event);

    if (typeof eventJson !== "string") {
      throw new TypeError("Audit event cannot be serialized");
    }

    return this.transaction.run(database => {
      const previous = database.prepare(`
        SELECT entry_hash
        FROM balabase_restore_authorization_audit
        ORDER BY sequence DESC
        LIMIT 1
      `).get();

      const previousHash = previous?.entry_hash ?? "GENESIS";

      const entryHash = createHash("sha256")
        .update(previousHash)
        .update("\n")
        .update(eventJson)
        .digest("hex");

      const result = database.prepare(`
        INSERT INTO balabase_restore_authorization_audit
          (event_json, previous_hash, entry_hash, recorded_at)
        VALUES (?, ?, ?, ?)
      `).run(
        eventJson,
        previousHash,
        entryHash,
        event.recordedAt
      );

      return Object.freeze({
        sequence: Number(result.lastInsertRowid),
        previousHash,
        entryHash,
        recordedAt: event.recordedAt
      });
    });
  }

  async getAll() {
    return this.database.prepare(`
      SELECT sequence, event_json, previous_hash, entry_hash, recorded_at
      FROM balabase_restore_authorization_audit
      ORDER BY sequence ASC
    `).all().map(row => ({
      sequence: Number(row.sequence),
      event: JSON.parse(row.event_json),
      previousHash: row.previous_hash,
      entryHash: row.entry_hash,
      recordedAt: Number(row.recorded_at)
    }));
  }
}
