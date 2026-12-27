/*
 * BALABASE RESTORE AUTHORIZATION REQUEST VALIDATOR
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationRequestValidator {
  validate(request = {}) {
    const reasons = [];

    if (!request || typeof request !== "object") {
      return {
        valid: false,
        reasons: ["request-required"]
      };
    }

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

    if (
      typeof request.resourceId === "string" &&
      request.resourceId.length > 1024
    ) {
      reasons.push("resourceId-too-long");
    }

    if (
      typeof request.operatorReference === "string" &&
      request.operatorReference.length > 200
    ) {
      reasons.push("operatorReference-too-long");
    }

    const supportedActions = new Set([
      "database.restore",
      "platform.database.restore",
      "notification.worker.execute"
    ]);

    if (
      typeof request.action === "string" &&
      !supportedActions.has(request.action)
    ) {
      reasons.push("unsupported-action");
    }

    if (request.action === "platform.database.restore") {
      if (request.confirmation !== "RESTORE_ALL_DATABASES") {
        reasons.push("platform-restore-confirmation-required");
      }
      if (request.projectId !== undefined) {
        reasons.push("platform-restore-must-not-have-project-scope");
      }
    } else if (request.confirmation !== undefined) {
      reasons.push("unexpected-platform-restore-confirmation");
    }

    return Object.freeze({
      valid: reasons.length === 0,
      reasons: Object.freeze(reasons)
    });
  }
}
