/*
 * BALABASE RESTORE AUTHORIZATION DEPENDENCY VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreAuthorizationDependencyValidator {
  static validate(dependencies = {}) {
    const required = [
      "persistence",
      "authorization",
      "projectAuthorization",
      "permissionPolicy"
    ];

    for (const key of required) {
      if (!dependencies[key]) {
        throw new Error(`Missing runtime dependency: ${key}`);
      }
    }

    if (!dependencies.persistence.revocationStorage ||
        !dependencies.persistence.replayStorage ||
        !dependencies.persistence.auditStorage) {
      throw new Error("Persistent authorization storage is incomplete.");
    }

    if (!dependencies.authorization.authorizationLifecycle) {
      throw new Error("Authorization lifecycle is unavailable.");
    }

    if (typeof dependencies.projectAuthorization.authorize !== "function") {
      throw new TypeError("Trusted project authorization is invalid.");
    }

    if (typeof dependencies.permissionPolicy.allows !== "function") {
      throw new TypeError("Permission policy is invalid.");
    }

    return true;
  }
}
