/*
 * BALABASE STAGE 17 RESTORE TRUSTED CONTEXT VALIDATOR
 * Version: 1.0.0
 *
 * Verifies trusted identity and project context
 * before restore authorization.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreTrustedContextValidator {
  validate(identity) {
    if (!identity || typeof identity !== "object") {
      throw new TypeError("Trusted identity is required.");
    }

    if (
      typeof identity.principalId !== "string" ||
      identity.principalId.trim() === ""
    ) {
      throw new Error("Trusted principal is invalid.");
    }

    if (
      typeof identity.projectId !== "string" ||
      identity.projectId.trim() === ""
    ) {
      throw new Error("Trusted project is invalid.");
    }

    if (
      identity.operatorReference !== null &&
      identity.operatorReference !== undefined &&
      (
        typeof identity.operatorReference !== "string" ||
        identity.operatorReference.trim() === ""
      )
    ) {
      throw new Error("Operator reference is invalid.");
    }

    return Object.freeze({
      principalId: identity.principalId.trim(),
      projectId: identity.projectId.trim(),
      operatorReference:
        identity.operatorReference?.trim() || null
    });
  }
}
