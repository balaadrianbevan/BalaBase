/*
 * BALABASE AUTHORIZATION READINESS VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationReadinessValidator {
  static validate(options = {}) {
    const required = [
      ["provider", options.provider, ["authorize", "verify"]],
      ["revocationStore", options.revocationStore, ["isRevoked", "assertNotRevoked"]],
      ["replayStore", options.replayStore, ["claim"]],
      ["auditRecorder", options.auditRecorder, ["record"]]
    ];

    const missing = [];

    for (const [name, instance, methods] of required) {
      for (const method of methods) {
        if (typeof instance?.[method] !== "function") {
          missing.push(`${name}.${method}`);
        }
      }
    }

    if (missing.length) {
      throw new Error(
        `Restore authorization is not ready: ${missing.join(", ")}`
      );
    }

    return true;
  }
}
