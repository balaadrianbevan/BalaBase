/*
 * BALABASE RECOVERY AUTHORIZATION AUDIT
 * Version: 1.0.0
 *
 * Records explicit recovery authorization decisions.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationAudit {
  constructor(options = {}) {
    this.auditStore = options.auditStore;

    if (
      !this.auditStore ||
      typeof this.auditStore.append !== "function"
    ) {
      throw new TypeError("auditStore is required");
    }
  }

  record(options = {}) {
    const {
      authorized,
      operatorReference,
      operationId,
      reason = null,
      evidenceReference = null
    } = options;

    if (typeof authorized !== "boolean") {
      throw new TypeError("authorized must be boolean");
    }

    if (
      typeof operatorReference !== "string" ||
      !operatorReference.trim()
    ) {
      throw new TypeError("operatorReference is required");
    }

    if (
      typeof operationId !== "string" ||
      !operationId.trim()
    ) {
      throw new TypeError("operationId is required");
    }

    if (
      reason !== null &&
      typeof reason !== "string"
    ) {
      throw new TypeError("reason must be a string or null");
    }

    return this.auditStore.append({
      eventType: "recovery-authorization-decision",
      operationId,
      outcome: authorized ? "authorized" : "denied",
      evidenceReference,
      details: {
        operatorReference,
        reason,
        explicitlyAuthorized: authorized,
        automaticAuthorization: false
      }
    });
  }
}
