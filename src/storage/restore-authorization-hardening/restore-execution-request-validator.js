/*
 * BALABASE RESTORE EXECUTION REQUEST VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreExecutionRequestValidator {
  static validate(request) {
    if (!request || typeof request !== "object") {
      throw new TypeError("Restore request required");
    }

    for (const field of [
      "projectId",
      "resourceId",
      "operatorReference"
    ]) {
      if (
        typeof request[field] !== "string" ||
        !request[field].trim()
      ) {
        throw new TypeError(`${field} is required`);
      }
    }

    if (request.action !== "database.restore") {
      throw new Error("Unsupported restore action");
    }

    if (!request.securityContext) {
      throw new Error("Trusted security context required");
    }

    return true;
  }
}
