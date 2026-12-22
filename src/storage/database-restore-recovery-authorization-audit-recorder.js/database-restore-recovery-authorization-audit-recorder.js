
/*
 * BALABASE AUTHORIZATION AUDIT RECORDER
 * Version: 1.0.0
 *
 * Records authorization decisions through an
 * injected persistent audit store.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationAuditRecorder {
  constructor(options = {}) {
    if (
      !options.auditStore ||
      typeof options.auditStore.append !== "function"
    ) {
      throw new TypeError("Persistent audit store required");
    }

    this.auditStore = options.auditStore;
  }

  record(decision = {}) {
    const allowedFields = [
      "authorizationId",
      "principalId",
      "action",
      "resourceId",
      "operatorReference",
      "authorized",
      "reason"
    ];

    const evidence = {};

    for (const field of allowedFields) {
      if (decision[field] !== undefined) {
        evidence[field] = decision[field];
      }
    }

    evidence.eventType = "authorization-decision";
    evidence.recordedAt = Date.now();

    return this.auditStore.append(evidence);
  }
}
