/*
 * BALABASE RESTORE AUTHORIZATION DECISION VALIDATOR
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationDecisionValidator {
  constructor({
    clock = Date.now,
    maximumLifetimeMs = 300000
  } = {}) {
    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    if (
      !Number.isSafeInteger(maximumLifetimeMs) ||
      maximumLifetimeMs <= 0
    ) {
      throw new RangeError("Invalid maximum authorization lifetime.");
    }

    this.clock = clock;
    this.maximumLifetimeMs = maximumLifetimeMs;
  }

  validate(decision, expected = {}) {
    const reasons = [];

    if (!decision || typeof decision !== "object") {
      return {
        valid: false,
        reasons: ["decision-required"]
      };
    }

    if (decision.authorized !== true) {
      reasons.push("authorization-not-granted");
    }

    for (const field of [
      "authorizationId",
      "principalId",
      "action",
      "resourceId",
      "operatorReference"
    ]) {
      if (
        typeof decision[field] !== "string" ||
        !decision[field].trim()
      ) {
        reasons.push(`${field}-invalid`);
      }
    }

    for (const field of [
      "principalId",
      "action",
      "resourceId",
      "projectId"
    ]) {
      if (
        expected[field] !== undefined &&
        decision[field] !== expected[field]
      ) {
        reasons.push(`${field}-mismatch`);
      }
    }

    const now = this.clock();

    if (!Number.isSafeInteger(now) || now < 0) {
      reasons.push("invalid-validation-clock");
    }

    if (
      !Number.isSafeInteger(decision.issuedAt) ||
      !Number.isSafeInteger(decision.expiresAt) ||
      decision.expiresAt <= decision.issuedAt
    ) {
      reasons.push("invalid-lifetime");
    } else if (Number.isSafeInteger(now)) {
      if (decision.issuedAt > now) {
        reasons.push("issued-in-future");
      }

      if (decision.expiresAt <= now) {
        reasons.push("authorization-expired");
      }

      if (
        decision.expiresAt - decision.issuedAt >
        this.maximumLifetimeMs
      ) {
        reasons.push("authorization-lifetime-too-long");
      }
    }

    return Object.freeze({
      valid: reasons.length === 0,
      reasons: Object.freeze(reasons),
      validatedAt: Number.isSafeInteger(now) ? now : null
    });
  }
}
