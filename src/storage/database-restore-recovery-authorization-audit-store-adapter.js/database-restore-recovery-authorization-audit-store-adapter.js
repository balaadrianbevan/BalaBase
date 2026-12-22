
/*
 * BALABASE AUTHORIZATION AUDIT STORE ADAPTER
 * Version: 1.0.0
 *
 * Adapts authorization lifecycle events to the
 * persistent recovery audit-store contract.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationAuditStoreAdapter {
  constructor(options = {}) {
    if (
      !options.auditStore ||
      typeof options.auditStore.append !== "function"
    ) {
      throw new TypeError("auditStore.append is required");
    }

    this.auditStore = options.auditStore;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function");
    }
  }

  async record(event = {}) {
    if (
      typeof event.authorizationId !== "string" ||
      !event.authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required");
    }

    if (
      typeof event.operatorReference !== "string" ||
      !event.operatorReference.trim()
    ) {
      throw new TypeError("operatorReference is required");
    }

    if (typeof event.eventType !== "string" || !event.eventType.trim()) {
      throw new TypeError("eventType is required");
    }

    const authorized = event.authorized === true;

    const evidence = {
      eventType: `authorization-${event.eventType}`,
      operationId: event.authorizationId,
      outcome: authorized ? "authorized" : "denied",
      evidenceReference: event.evidenceReference ?? null,
      details: {
        authorizationId: event.authorizationId,
        principalId: event.principalId ?? null,
        action: event.action ?? null,
        resourceId: event.resourceId ?? null,
        projectId: event.projectId ?? null,
        operatorReference: event.operatorReference,
        reason: event.reason ?? null,
        explicitlyAuthorized: authorized,
        automaticAuthorization: false,
        recordedAt: this.clock()
      }
    };

    return this.auditStore.append(evidence);
  }
}
