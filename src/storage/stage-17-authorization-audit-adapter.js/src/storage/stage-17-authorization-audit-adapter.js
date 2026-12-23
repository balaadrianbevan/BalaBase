/*
 * BALABASE AUTHORIZATION AUDIT ADAPTER
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationAuditAdapter {
  constructor(options = {}) {
    if (
      !options.auditStore ||
      typeof options.auditStore.append !== "function"
    ) {
      throw new TypeError("Persistent audit store is required");
    }

    this.auditStore = options.auditStore;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("Clock must be a function");
    }
  }

  async record(event = {}) {
    const allowedEvents = new Set([
      "requested",
      "approved",
      "denied",
      "consumed",
      "revoked",
      "failed"
    ]);

    if (!allowedEvents.has(event.eventType)) {
      throw new Error("Unsupported authorization audit event");
    }

    if (
      typeof event.authorizationId !== "string" ||
      !event.authorizationId.trim()
    ) {
      throw new TypeError("Authorization ID is required");
    }

    const timestamp = this.clock();

    if (!Number.isSafeInteger(timestamp)) {
      throw new Error("Invalid audit timestamp");
    }

    const record = Object.freeze({
      eventType: event.eventType,
      operationId: event.authorizationId,
      outcome: event.authorized === true
        ? "success"
        : "rejected",
      evidenceReference: event.evidenceReference ?? null,
      details: Object.freeze({
        principalId: event.principalId ?? null,
        projectId: event.projectId ?? null,
        resourceId: event.resourceId ?? null,
        action: event.action ?? null,
        operatorReference: event.operatorReference ?? null,
        reason: event.reason ?? null,
        timestamp
      })
    });

    await this.auditStore.append(record);

    return true;
  }
}
