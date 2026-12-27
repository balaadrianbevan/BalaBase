/*
 * BALABASE RESTORE RECOVERY REQUEST VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryRequestValidator {
  validate(request = {}) {
    if (!request || typeof request !== "object") {
      throw new TypeError("An authorization request is required.");
    }

    if (
      typeof request.principalId !== "string" ||
      !request.principalId.trim()
    ) {
      throw new TypeError("principalId is required.");
    }

    if (
      typeof request.projectId !== "string" ||
      !request.projectId.trim()
    ) {
      throw new TypeError("projectId is required.");
    }

    if (
      typeof request.resourceId !== "string" ||
      !request.resourceId.trim() ||
      request.resourceId.length > 1024
    ) {
      throw new TypeError("A valid resourceId is required.");
    }

    if (
      typeof request.operatorReference !== "string" ||
      !request.operatorReference.trim() ||
      request.operatorReference.length > 200
    ) {
      throw new TypeError("A valid operatorReference is required.");
    }

    if (
      request.action !== undefined &&
      request.action !== "database.restore"
    ) {
      throw new Error("Unsupported authorization action.");
    }

    return true;
  }
}
