/*
 * BALABASE AUTHORIZATION DECISION VALIDATOR
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationDecisionValidator {
  constructor(options = {}) {
    this.clock = options.clock ?? Date.now;
    this.maximumLifetimeMs =
      options.maximumLifetimeMs ?? 300000;

    if (typeof this.clock !== "function") {
      throw new TypeError("Clock must be a function");
    }

    if (
      !Number.isSafeInteger(this.maximumLifetimeMs) ||
      this.maximumLifetimeMs <= 0
    ) {
      throw new TypeError("Invalid maximum authorization lifetime");
    }
  }

  validate(decision, expected = {}) {
    if (!decision || typeof decision !== "object") {
      throw new Error("Authorization decision is required");
    }

    if (decision.authorized !== true) {
      throw new Error("Authorization was denied");
    }

    const required = [
      "authorizationId",
      "principalId",
      "projectId",
      "resourceId",
      "action",
      "operatorReference"
    ];

    for (const field of required) {
      if (
        typeof decision[field] !== "string" ||
        !decision[field].trim()
      ) {
        throw new Error(`Invalid decision field: ${field}`);
      }
    }

    for (const field of required) {
      if (
        typeof expected[field] !== "string" ||
        decision[field] !== expected[field]
      ) {
        throw new Error(
          `Authorization ${field} mismatch`
        );
      }
    }

    const now = this.clock();

    if (
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(decision.issuedAt) ||
      !Number.isSafeInteger(decision.expiresAt)
    ) {
      throw new Error("Invalid authorization timestamps");
    }

    if (
      decision.issuedAt > now ||
      decision.expiresAt <= now ||
      decision.expiresAt <= decision.issuedAt
    ) {
      throw new Error("Authorization is not currently valid");
    }

    if (
      decision.expiresAt - decision.issuedAt >
      this.maximumLifetimeMs
    ) {
      throw new Error("Authorization lifetime exceeds policy");
    }

    return true;
  }
}
