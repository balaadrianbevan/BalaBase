/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME REQUEST VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreAuthorizationRuntimeRequestValidator {
  static validate(request = {}) {
    const required = [
      "securityContext",
      "principalId",
      "projectId",
      "resourceId",
      "action",
      "operatorReference"
    ];

    for (const key of required) {
      if (typeof request[key] !== "string" || !request[key].trim()) {
        throw new TypeError(`Invalid authorization request field: ${key}`);
      }
    }

    if (request.action !== "database.restore") {
      throw new Error("Unsupported restore authorization action.");
    }

    if (!request.securityContext ||
        typeof request.securityContext !== "object") {
      throw new TypeError("Trusted security context is required.");
    }

    return Object.freeze({
      ...request,
      principalId: request.principalId.trim(),
      projectId: request.projectId.trim(),
      resourceId: request.resourceId.trim(),
      action: request.action,
      operatorReference: request.operatorReference.trim()
    });
  }
}
