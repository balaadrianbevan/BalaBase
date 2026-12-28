/*
 * BALABASE AUTHORIZATION AUDIT RECORDER
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

const ALLOWED_FIELDS = new Set([
  "authorizationId",
  "principalId",
  "action",
  "resourceId",
  "projectId",
  "operatorReference",
  "authorized",
  "reason",
  "consumedAt",
  "eventType",
  "revokedAt"
]);

export class DatabaseRestoreRecoveryAuthorizationAuditRecorder {
  constructor(options = {}) {
    if (
      !options.auditStore ||
      typeof options.auditStore.append !== "function"
    ) {
      throw new TypeError("Persistent audit store required");
    }

    this.auditStore = options.auditStore;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function");
    }
  }

  async record(decision = {}) {
    if (
      !decision ||
      typeof decision !== "object" ||
      Array.isArray(decision)
    ) {
      throw new TypeError("Audit decision must be an object");
    }

    const evidence = {};

    for (const field of ALLOWED_FIELDS) {
      if (decision[field] !== undefined) {
        const value = decision[field];

        if (value === null && field === "projectId") {
          evidence[field] = null;
          continue;
        }

        if (
          typeof value !== "string" &&
          typeof value !== "boolean" &&
          typeof value !== "number"
        ) {
          throw new TypeError(`Invalid audit field: ${field}`);
        }

        evidence[field] = value;
      }
    }

    if (
      evidence.eventType !== undefined &&
      (
        typeof evidence.eventType !== "string" ||
        !evidence.eventType.trim()
      )
    ) {
      throw new TypeError("Invalid audit event type");
    }

    const recordedAt = this.clock();

    if (!Number.isSafeInteger(recordedAt)) {
      throw new Error("Invalid audit clock");
    }

    evidence.eventType ??= "authorization-decision";
    evidence.recordedAt = recordedAt;

    const result = await this.auditStore.append(
      Object.freeze(evidence)
    );

    if (result === false || result === null || result === undefined) {
      throw new Error("Authorization audit persistence failed");
    }

    return result;
  }
}
