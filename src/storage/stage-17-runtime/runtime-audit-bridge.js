/*
 * BALABASE RUNTIME AUDIT BRIDGE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RuntimeAuditBridge {
  constructor(options = {}) {
    if (typeof options.auditRecorder?.record !== "function") {
      throw new TypeError("A valid audit recorder is required");
    }

    this.recorder = options.auditRecorder;
    this.clock = options.clock ?? Date.now;
  }

  async record(event = {}) {
    const eventType = event.eventType;
    const operationId = event.operationId;

    if (
      typeof eventType !== "string" ||
      eventType.trim() === ""
    ) {
      throw new TypeError("Audit eventType is required");
    }

    if (
      typeof operationId !== "string" ||
      operationId.trim() === ""
    ) {
      throw new TypeError("Audit operationId is required");
    }

    const timestamp = this.clock();

    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error("Audit clock returned an invalid timestamp");
    }

    return this.recorder.record({
      eventType,
      operationId,
      timestamp,
      outcome: event.outcome ?? "unknown",
      authorizationId: event.authorizationId ?? null,
      principalId: event.principalId ?? null,
      projectId: event.projectId ?? null,
      evidenceReference: event.evidenceReference ?? null
    });
  }
}
