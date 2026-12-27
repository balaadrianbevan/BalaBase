/*
 * BALABASE SQLITE AUTHORIZATION REVOCATION ADAPTER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class SQLiteAuthorizationRevocationAdapter {
  constructor(options = {}) {
    if (!options.database) {
      throw new TypeError("database is required");
    }

    this.database = options.database;
  }

  async get(authorizationId) {
    const row = this.database.prepare(`
      SELECT record_json
      FROM balabase_restore_authorization_revocations
      WHERE authorization_id = ?
    `).get(authorizationId);

    return row ? JSON.parse(row.record_json) : null;
  }

  async put(authorizationId, record) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim() ||
      !record ||
      record.authorizationId !== authorizationId ||
      record.revoked !== true ||
      !Number.isSafeInteger(record.revokedAt)
    ) {
      throw new TypeError("Invalid revocation record");
    }

    this.database.prepare(`
      INSERT INTO balabase_restore_authorization_revocations
        (authorization_id, record_json, revoked_at)
      VALUES (?, ?, ?)
      ON CONFLICT(authorization_id) DO UPDATE SET
        record_json = excluded.record_json,
        revoked_at = excluded.revoked_at
    `).run(
      authorizationId,
      JSON.stringify(record),
      record.revokedAt
    );

    return true;
  }
}
