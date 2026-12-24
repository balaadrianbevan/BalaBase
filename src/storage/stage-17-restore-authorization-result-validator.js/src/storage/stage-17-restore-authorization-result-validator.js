/*
 * BALABASE STAGE 17 RESTORE AUTHORIZATION RESULT VALIDATOR
 * Version: 1.0.0
 *
 * Validates authorization evidence before execution.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreAuthorizationResultValidator {
  validate(result, expected = {}) {
    if (!result || typeof result !== "object") {
      throw new Error("Authorization result is missing.");
    }

    if (
      typeof result.authorizationId !== "string" ||
      result.authorizationId.trim() === ""
    ) {
      throw new Error("Authorization ID is invalid.");
    }

    if (result.consumed !== true) {
      throw new Error("Authorization has not been consumed.");
    }

    if (
      expected.principalId &&
      result.principalId !== expected.principalId
    ) {
      throw new Error("Authorization principal mismatch.");
    }

    if (
      expected.projectId &&
      result.projectId !== expected.projectId
    ) {
      throw new Error("Authorization project mismatch.");
    }

    if (
      expected.action &&
      result.action !== expected.action
    ) {
      throw new Error("Authorization action mismatch.");
    }

    return Object.freeze({
      authorizationId: result.authorizationId,
      consumed: true,
      principalId: result.principalId,
      projectId: result.projectId,
      action: result.action
    });
  }
}
