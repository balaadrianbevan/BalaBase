/*
 * BALABASE RESTORE RECOVERY RESOURCE SCOPE VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryResourceScopeValidator {
  validate(options = {}) {
    const {
      requestedResourceId,
      decisionResourceId,
      projectId
    } = options;

    if (
      typeof requestedResourceId !== "string" ||
      !requestedResourceId.trim()
    ) {
      throw new TypeError("requestedResourceId is required.");
    }

    if (
      typeof decisionResourceId !== "string" ||
      !decisionResourceId.trim()
    ) {
      throw new TypeError("decisionResourceId is required.");
    }

    if (requestedResourceId !== decisionResourceId) {
      throw new Error("Authorization resource scope mismatch.");
    }

    if (
      typeof projectId !== "string" ||
      !projectId.trim()
    ) {
      throw new TypeError("A project scope is required.");
    }

    return true;
  }
}
