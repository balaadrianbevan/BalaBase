
/*
 * BALABASE RECOVERY RESOURCE SCOPE VALIDATOR
 * Version: 1.0.0
 *
 * Prevents authorization across unrelated resources.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryResourceScopeValidator {
  validate(context, resource = {}) {
    if (!context || !resource) {
      return {
        valid: false,
        reason: "context-and-resource-required"
      };
    }

    if (
      typeof context.resourceId !== "string" ||
      typeof resource.resourceId !== "string"
    ) {
      return {
        valid: false,
        reason: "resource-identifiers-required"
      };
    }

    if (context.resourceId !== resource.resourceId) {
      return {
        valid: false,
        reason: "resource-scope-mismatch"
      };
    }

    if (
      resource.projectId !== undefined &&
      context.projectId !== undefined &&
      resource.projectId !== context.projectId
    ) {
      return {
        valid: false,
        reason: "project-scope-mismatch"
      };
    }

    return {
      valid: true,
      reason: null
    };
  }
}
