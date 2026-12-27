/*
 * BALABASE RESTORE RECOVERY AUDIT RECORDER ADAPTER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuditRecorder {
  constructor({ recorder } = {}) {
    if (!recorder || typeof recorder.record !== "function") {
      throw new TypeError("A compatible audit recorder is required.");
    }

    this.recorder = recorder;
  }

  record(event = {}) {
    if (!event || typeof event !== "object") {
      throw new TypeError("An audit event is required.");
    }

    return this.recorder.record({
      eventType: event.eventType,
      authorizationId: event.authorizationId ?? null,
      principalId: event.principalId ?? null,
      resourceId: event.resourceId ?? null,
      evidence: event.evidence ?? {}
    });
  }

  recordAccepted(decision) {
    return this.record({
      eventType: "restore.authorization.accepted",
      authorizationId: decision.authorizationId,
      principalId: decision.principalId,
      resourceId: decision.resourceId,
      evidence: {
        projectId: decision.projectId,
        expiresAt: decision.expiresAt
      }
    });
  }

  recordDenied(request, reason) {
    return this.record({
      eventType: "restore.authorization.denied",
      principalId: request?.principalId ?? null,
      resourceId: request?.resourceId ?? null,
      evidence: {
        reason: String(reason ?? "Authorization denied").slice(0, 500)
      }
    });
  }
}
