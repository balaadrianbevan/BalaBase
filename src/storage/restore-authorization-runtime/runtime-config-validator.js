/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME CONFIG VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreAuthorizationRuntimeConfigValidator {
  static validate(options = {}) {
    if (!options || typeof options !== "object") {
      throw new TypeError("Runtime options are required.");
    }

    if (!options.database ||
        typeof options.database.prepare !== "function" ||
        typeof options.database.exec !== "function") {
      throw new TypeError("A valid SQLite database is required.");
    }

    if (!options.projectAuthorization ||
        typeof options.projectAuthorization.authorize !== "function") {
      throw new TypeError("Trusted project authorization is required.");
    }

    if (!options.permissionPolicy ||
        typeof options.permissionPolicy.allows !== "function") {
      throw new TypeError("A permission policy is required.");
    }

    if (options.clock !== undefined &&
        typeof options.clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    if (options.maximumLifetimeMs !== undefined &&
        (!Number.isSafeInteger(options.maximumLifetimeMs) ||
         options.maximumLifetimeMs < 1)) {
      throw new RangeError("maximumLifetimeMs must be a positive safe integer.");
    }

    if (options.isProduction === true && options.isPersistent !== true) {
      throw new Error("Production authorization storage must be persistent.");
    }

    return Object.freeze({
      database: options.database,
      projectAuthorization: options.projectAuthorization,
      permissionPolicy: options.permissionPolicy,
      clock: options.clock ?? Date.now,
      maximumLifetimeMs: options.maximumLifetimeMs ?? 300000,
      isProduction: options.isProduction === true,
      isPersistent: options.isPersistent === true,
      persistenceConfig: options.persistenceConfig ?? {}
    });
  }
}
