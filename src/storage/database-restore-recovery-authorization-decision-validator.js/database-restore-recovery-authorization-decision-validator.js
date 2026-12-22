
/*
 * BALABASE AUTHORIZATION DECISION VALIDATOR
 * Version: 1.0.0
 *
 * Validates trusted authorization decisions.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationDecisionValidator {
  constructor(options = {}) {
    this.clock = options.clock ?? Date.now;
    this.maximumLifetimeMs =
      options.maximumLifetimeMs ?? 300000;

    if (
      typeof this.clock !== "function" ||
      !Number.isSafeInteger(this.maximumLifetimeMs) ||
      this.maximumLifetimeMs <= 0
    ) {
      throw new TypeError("Invalid validator configuration");
    }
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

    if (
      expected.principalId !== undefined &&
      decision.principalId !== expected.principalId
    ) {
      reasons.push("principal-mismatch");
    }

    if (
      expected.action !== undefined &&
      decision.action !== expected.action
    ) {
      reasons.push("action-mismatch");
    }

    if (
      expected.resourceId !== undefined &&
      decision.resourceId !== expected.resourceId
    ) {
      reasons.push("resource-mismatch");
    }

    const now = this.clock();

    if (
      !Number.isSafeInteger(decision.issuedAt) ||
      !Number.isSafeInteger(decision.expiresAt) ||
      decision.expiresAt <= decision.issuedAt
    ) {
      reasons.push("invalid-lifetime");
    } else {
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

    return {
      valid: reasons.length === 0,
      reasons,
      validatedAt: now
    };
  }
}
