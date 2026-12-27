/*
 * BALABASE AUTHORIZATION REVOCATION STORAGE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationRevocationStorage {
  constructor({ database, clock = Date.now } = {}) {
    if (!database || typeof database.prepare !== "function") {
      throw new TypeError("A compatible database is required.");
    }

    if (typeof clock !== "function") {
      throw new TypeError("Clock must be a function.");
    }

    this.database = database;
    this.clock = clock;

    this.getStatement = database.prepare(`
      SELECT authorization_id, revoked_at, reason, evidence
      FROM restore_authorization_revocations
      WHERE authorization_id = ?
    `);

    this.putStatement = database.prepare(`
      INSERT INTO restore_authorization_revocations (
        authorization_id, revoked_at, reason, evidence
      )
      VALUES (?, ?, ?, ?)
      ON CONFLICT(authorization_id) DO NOTHING
    `);
  }

  get(authorizationId) {
    this.#assertId(authorizationId);

    const row = this.getStatement.get(authorizationId);

    if (!row) return null;

    return Object.freeze({
      authorizationId: row.authorization_id,
      revokedAt: row.revoked_at,
      reason: row.reason,
      evidence: JSON.parse(row.evidence)
    });
  }

  put(authorizationId, evidence = {}) {
    this.#assertId(authorizationId);

    if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
      throw new TypeError("Revocation evidence must be an object.");
    }

    const reason = String(evidence.reason ?? "revoked").slice(0, 256);

    const serialized = JSON.stringify(evidence);

    if (serialized.length > 16384) {
      throw new RangeError("Revocation evidence is too large.");
    }

    const result = this.putStatement.run(
      authorizationId,
      this.clock(),
      reason,
      serialized
    );

    return Object.freeze({
      revoked: Number(result.changes) === 1,
      authorizationId
    });
  }

  #assertId(value) {
    if (
      typeof value !== "string" ||
      value.length < 8 ||
      value.length > 256
    ) {
      throw new TypeError("Invalid authorization identifier.");
    }
  }
}
