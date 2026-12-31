/*
 * BALABASE RESTORE AUTHORIZATION REQUEST VALIDATOR
 * Version: 1.3.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationRequestValidator {
  validate(request = {}) {
    const reasons = [];

    if (!request || typeof request !== "object" || Array.isArray(request)) {
      return Object.freeze({
        valid: false,
        reasons: Object.freeze(["request-required"])
      });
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

    const isPlatformRestore =
      request.action === "platform.database.restore";

    if (isPlatformRestore) {
      if (request.projectId !== null && request.projectId !== undefined) {
        reasons.push("platform-restore-must-have-null-project-scope");
      }
      if (request.confirmation !== "RESTORE_ALL_DATABASES") {
        reasons.push("platform-restore-confirmation-required");
      }
    } else {
      if (
        typeof request.projectId !== "string" ||
        !request.projectId.trim()
      ) {
        reasons.push("projectId-required");
      }
      if (request.confirmation !== undefined) {
        reasons.push("unexpected-platform-restore-confirmation");
      }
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

    return Object.freeze({
      valid: reasons.length === 0,
      reasons: Object.freeze(reasons)
    });
  }
}
