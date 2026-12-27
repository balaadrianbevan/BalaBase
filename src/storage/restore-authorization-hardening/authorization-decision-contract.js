/*
 * BALABASE AUTHORIZATION DECISION CONTRACT
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationDecisionContract {
  static validate(decision) {
    if (!decision || typeof decision !== "object") {
      throw new TypeError("Authorization decision required");
    }

    const strings = [
      "authorizationId",
      "principalId",
      "action",
      "resourceId",
      "projectId",
      "operatorReference"
    ];

    for (const field of strings) {
      if (
        typeof decision[field] !== "string" ||
        !decision[field].trim()
      ) {
        throw new TypeError(`Invalid decision field: ${field}`);
      }
    }

    if (
      decision.authorized !== true ||
      decision.action !== "database.restore"
    ) {
      throw new Error("Restore authorization not granted");
    }

    if (
      !Number.isSafeInteger(decision.issuedAt) ||
      !Number.isSafeInteger(decision.expiresAt) ||
      decision.expiresAt <= decision.issuedAt
    ) {
      throw new TypeError("Invalid authorization lifetime");
    }

    return true;
  }
}
