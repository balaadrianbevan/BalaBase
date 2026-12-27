/*
 * BALABASE RESTORE RECOVERY DECISION VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryDecisionValidator {
  constructor(options = {}) {
    const {
      clock = () => Date.now(),
      maximumLifetimeMs = 300000
    } = options;

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    if (
      !Number.isSafeInteger(maximumLifetimeMs) ||
      maximumLifetimeMs < 1000
    ) {
      throw new RangeError("Invalid maximumLifetimeMs.");
    }

    this.clock = clock;
    this.maximumLifetimeMs = maximumLifetimeMs;
  }

  validate(decision) {
    if (!decision || decision.authorized !== true) {
      throw new Error("An approved authorization decision is required.");
    }

    for (const field of [
      "authorizationId",
      "principalId",
      "projectId",
      "resourceId",
      "action"
    ]) {
      if (
        typeof decision[field] !== "string" ||
        !decision[field].trim()
      ) {
        throw new TypeError(`Invalid decision field: ${field}`);
      }
    }

    if (decision.action !== "database.restore") {
      throw new Error("Decision action is not permitted.");
    }

    if (
      !Number.isSafeInteger(decision.issuedAt) ||
      !Number.isSafeInteger(decision.expiresAt)
    ) {
      throw new TypeError("Decision timestamps must be safe integers.");
    }

    const now = this.clock();

    if (
      decision.issuedAt > now ||
      decision.expiresAt <= now ||
      decision.expiresAt <= decision.issuedAt ||
      decision.expiresAt - decision.issuedAt >
        this.maximumLifetimeMs
    ) {
      throw new Error("Authorization decision has an invalid lifetime.");
    }

    return true;
  }
}
