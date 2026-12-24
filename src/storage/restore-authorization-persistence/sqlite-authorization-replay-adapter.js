/*
 * BALABASE SQLITE AUTHORIZATION REPLAY ADAPTER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class SQLiteAuthorizationReplayAdapter {
  constructor(options = {}) {
    if (!options.database) {
      throw new TypeError("database is required");
    }

    this.database = options.database;
  }

  async putIfAbsent(authorizationId, record) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim() ||
      !record ||
      record.authorizationId !== authorizationId ||
      !Number.isSafeInteger(record.claimedAt) ||
      !Number.isSafeInteger(record.expiresAt) ||
      record.expiresAt <= record.claimedAt
    ) {
      throw new TypeError("Invalid replay record");
    }

    const result = this.database.prepare(`
      INSERT OR IGNORE INTO balabase_restore_authorization_replays
        (authorization_id, record_json, claimed_at, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(
      authorizationId,
      JSON.stringify(record),
      record.claimedAt,
      record.expiresAt
    );

    return Number(result.changes) === 1;
  }

  async get(authorizationId) {
    const row = this.database.prepare(`
      SELECT record_json
      FROM balabase_restore_authorization_replays
      WHERE authorization_id = ?
    `).get(authorizationId);

    return row ? JSON.parse(row.record_json) : null;
  }
}
