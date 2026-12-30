/*
 * BALABASE STAGE 17 RESTORE AUDIT EVENT BUILDER
 * Version: 1.0.0
 *
 * Produces normalized restore audit events.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreAuditEventBuilder {
  constructor(options = {}) {
    this.clock = options.clock || Date.now;
  }

  build(options = {}) {
    const allowedOutcomes = new Set([
      "started",
      "succeeded",
      "failed",
      "denied"
    ]);

    if (!allowedOutcomes.has(options.outcome)) {
      throw new Error("Invalid restore audit outcome.");
    }

    if (
      typeof options.operationId !== "string" ||
      options.operationId.trim() === ""
    ) {
      throw new Error("Operation ID is required.");
    }

    const timestamp = this.clock();

    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error("Invalid audit timestamp.");
    }

    return Object.freeze({
      eventType: "database_restore",
      operationId: options.operationId,
      authorizationId: options.authorizationId || null,
      principalId: options.principalId || null,
      projectId: options.projectId || null,
      outcome: options.outcome,
      timestamp
    });
  }
}
