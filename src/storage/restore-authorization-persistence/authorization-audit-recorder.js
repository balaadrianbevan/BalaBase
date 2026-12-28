/*
 * BALABASE RESTORE AUTHORIZATION AUDIT RECORDER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationAuditRecorder {
  constructor({ database, clock = () => Date.now() } = {}) {
    if (!database || typeof database.prepare !== "function") {
      throw new TypeError("A SQLite-compatible database is required.");
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    this.clock = clock;

    this.insertStatement = database.prepare(`
      INSERT INTO restore_authorization_audit (
        event_type,
        authorization_id,
        principal_id,
        resource_id,
        occurred_at,
        evidence_json
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `);
  }

  record(event = {}) {
    const eventType = String(event.eventType ?? "").trim();

    if (!eventType || eventType.length > 120) {
      throw new TypeError("A valid eventType is required.");
    }

    const authorizationId =
      event.authorizationId == null
        ? null
        : String(event.authorizationId);

    const principalId =
      event.principalId == null
        ? null
        : String(event.principalId);

    const resourceId =
      event.resourceId == null
        ? null
        : String(event.resourceId);

    const evidence = event.evidence ?? {};
    const evidenceJson = JSON.stringify(evidence);

    if (evidenceJson.length > 16000) {
      throw new RangeError("Audit evidence exceeds the size limit.");
    }

    const occurredAt = this.clock();

    if (!Number.isSafeInteger(occurredAt) || occurredAt < 0) {
      throw new TypeError("clock returned an invalid timestamp.");
    }

    this.insertStatement.run(
      eventType,
      authorizationId,
      principalId,
      resourceId,
      occurredAt,
      evidenceJson
    );

    return Object.freeze({
      eventType,
      authorizationId,
      principalId,
      resourceId,
      occurredAt
    });
  }
}
