/*
 * BALABASE AUTHORIZATION REQUEST VALIDATOR
 * Version: 1.0.0
 *
 * Validates authorization request identity and scope.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationRequestValidator {
  validate(request = {}) {
    const reasons = [];

    for (const field of [
      "principalId",
      "action",
      "resourceId",
      "operatorReference"
    ]) {
      if (
        typeof request[field] !== "string" ||
        !request[field].trim()
      ) {
        reasons.push(`${field}-required`);
      }
    }

    if (
      request.projectId !== undefined &&
      (
        typeof request.projectId !== "string" ||
        !request.projectId.trim()
      )
    ) {
      reasons.push("projectId-invalid");
    }

    return {
      valid: reasons.length === 0,
      reasons
    };
  }
}
