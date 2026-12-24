/*
 * BALABASE RUNTIME DEPENDENCY VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RuntimeDependencyValidator {
  static validate(options = {}) {
    const required = [
      "authorizationLifecycle",
      "restoreCoordinator",
      "auditRecorder"
    ];

    const missing = required.filter(
      (name) => !options[name]
    );

    if (missing.length > 0) {
      throw new TypeError(
        `Missing runtime dependencies: ${missing.join(", ")}`
      );
    }

    if (
      typeof options.authorizationLifecycle.authorize !== "function"
    ) {
      throw new TypeError(
        "authorizationLifecycle.authorize must be a function"
      );
    }

    if (
      typeof options.restoreCoordinator.restore !== "function"
    ) {
      throw new TypeError(
        "restoreCoordinator.restore must be a function"
      );
    }

    if (typeof options.auditRecorder.record !== "function") {
      throw new TypeError(
        "auditRecorder.record must be a function"
      );
    }

    return Object.freeze({
      authorizationLifecycle: options.authorizationLifecycle,
      restoreCoordinator: options.restoreCoordinator,
      auditRecorder: options.auditRecorder,
      healthChecks: options.healthChecks ?? [],
      clock: options.clock ?? Date.now
    });
  }
}
