/*
 * BALABASE RESTORE DEPENDENCY VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreDependencyValidator {
  static validate(options = {}) {
    const required = [
      "authorizationLifecycle",
      "restoreExecutor",
      "auditRecorder",
      "identityResolver"
    ];

    const missing = required.filter(
      (key) => options[key] === undefined ||
        options[key] === null
    );

    if (missing.length) {
      throw new TypeError(
        `Missing restore dependencies: ${missing.join(", ")}`
      );
    }

    if (
      typeof options.authorizationLifecycle.authorize !== "function"
    ) {
      throw new TypeError(
        "authorizationLifecycle.authorize must be a function"
      );
    }

    if (typeof options.restoreExecutor !== "function") {
      throw new TypeError("restoreExecutor must be a function");
    }

    if (typeof options.auditRecorder.record !== "function") {
      throw new TypeError("auditRecorder.record must be a function");
    }

    if (typeof options.identityResolver !== "function") {
      throw new TypeError("identityResolver must be a function");
    }

    if (
      options.maximumBodyBytes !== undefined &&
      (!Number.isSafeInteger(options.maximumBodyBytes) ||
        options.maximumBodyBytes < 1)
    ) {
      throw new RangeError("Invalid request body limit.");
    }

    if (
      options.clock !== undefined &&
      typeof options.clock !== "function"
    ) {
      throw new TypeError("clock must be a function.");
    }

    return Object.freeze({
      authorizationLifecycle: options.authorizationLifecycle,
      restoreExecutor: options.restoreExecutor,
      auditRecorder: options.auditRecorder,
      identityResolver: options.identityResolver,
      healthChecks: options.healthChecks ?? [],
      maximumBodyBytes: options.maximumBodyBytes ?? 65536,
      clock: options.clock ?? Date.now
    });
  }
}
