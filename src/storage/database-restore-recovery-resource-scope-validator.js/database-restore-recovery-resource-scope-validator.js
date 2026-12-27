/*
 * BALABASE RESTORE RECOVERY RESOURCE SCOPE VALIDATOR
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryResourceScopeValidator {
  validate(decision, expected = {}) {
    const reasons = [];

    if (!decision || typeof decision !== "object") {
      return {
        valid: false,
        reason: "decision-required"
      };
    }

    if (
      typeof expected.resourceId !== "string" ||
      !expected.resourceId.trim()
    ) {
      reasons.push("requested-resource-required");
    }

    if (
      typeof decision.resourceId !== "string" ||
      !decision.resourceId.trim()
    ) {
      reasons.push("decision-resource-required");
    }

    if (
      expected.resourceId !== undefined &&
      decision.resourceId !== expected.resourceId
    ) {
      reasons.push("resource-scope-mismatch");
    }

    if (
      expected.projectId !== undefined &&
      decision.projectId !== expected.projectId
    ) {
      reasons.push("project-scope-mismatch");
    }

    return Object.freeze({
      valid: reasons.length === 0,
      reason: reasons[0] ?? null,
      reasons: Object.freeze(reasons)
    });
  }
}
