/*
 * BALABASE RESTORE RUNTIME AUDIT RECORDER
 * Version: 1.0.0
 * Adapts runtime events to the append-only SQLite audit chain.
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreRuntimeAuditRecorder {
  constructor(options = {}) {
    if (typeof options.auditStore?.append !== "function") {
      throw new TypeError("A persistent auditStore.append function is required");
    }

    this.auditStore = options.auditStore;
  }

  async record(event = {}) {
    if (
      typeof event.eventType !== "string" ||
      !event.eventType.trim() ||
      event.eventType.length > 120
    ) {
      throw new TypeError("A valid restore audit eventType is required");
    }

    if (
      typeof event.operationId !== "string" ||
      !event.operationId.trim() ||
      event.operationId.length > 200
    ) {
      throw new TypeError("A valid restore audit operationId is required");
    }

    if (
      !Number.isSafeInteger(event.timestamp) ||
      event.timestamp < 0
    ) {
      throw new TypeError("A valid restore audit timestamp is required");
    }

    const record = Object.freeze({
      eventType: event.eventType,
      operationId: event.operationId,
      outcome: String(event.outcome ?? "unknown").slice(0, 40),
      authorizationId: event.authorizationId ?? null,
      principalId: event.principalId ?? null,
      projectId: event.projectId ?? null,
      evidenceReference: event.evidenceReference ?? null,
      recordedAt: event.timestamp
    });

    return this.auditStore.append(record);
  }
}
