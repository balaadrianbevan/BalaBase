/*
 * BALABASE RESTORE AUTHORIZATION READINESS VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreAuthorizationReadinessValidator {
  static validate(runtime) {
    if (!runtime || typeof runtime !== "object") {
      throw new TypeError("Runtime is required.");
    }

    const checks = {
      persistence: Boolean(runtime.persistence),
      authorization: Boolean(runtime.authorization),
      lifecycle: Boolean(runtime.authorization?.authorizationLifecycle),
      state: runtime.state?.isReady?.() === true
    };

    const ready = Object.values(checks).every(Boolean);

    return Object.freeze({
      ready,
      checks: Object.freeze(checks),
      checkedAt: Date.now()
    });
  }

  static assertReady(runtime) {
    const result = this.validate(runtime);

    if (!result.ready) {
      throw new Error("Restore authorization runtime is not ready.");
    }

    return result;
  }
}
