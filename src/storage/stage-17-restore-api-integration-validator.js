/*
 * BALABASE STAGE 17 RESTORE API INTEGRATION VALIDATOR
 * Version: 1.0.0
 *
 * Checks API integration dependencies and
 * middleware registration requirements.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreApiIntegrationValidator {
  validate(options = {}) {
    const checks = {
      registrar:
        typeof options.registrar?.register === "function",

      controller:
        typeof options.controller?.handle === "function",

      authenticationMiddleware:
        typeof options.authenticationMiddleware === "function",

      permissionMiddleware:
        typeof options.permissionMiddleware === "function",

      readinessMiddleware:
        typeof options.readinessMiddleware === "function"
    };

    const failed = Object.entries(checks)
      .filter(([, valid]) => valid !== true)
      .map(([name]) => name);

    return Object.freeze({
      valid: failed.length === 0,
      checks: Object.freeze(checks),
      failed: Object.freeze(failed)
    });
  }

  assertValid(options) {
    const result = this.validate(options);

    if (!result.valid) {
      throw new Error(
        `Restore API integration invalid: ${result.failed.join(", ")}`
      );
    }

    return result;
  }
}
