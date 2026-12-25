/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME HEALTH SERVICE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { RestoreAuthorizationReadinessValidator }
  from "./runtime-readiness-validator.js";

export class RestoreAuthorizationRuntimeHealthService {
  constructor({ runtime, clock = Date.now } = {}) {
    if (!runtime) throw new TypeError("runtime is required.");
    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    this.runtime = runtime;
    this.clock = clock;
  }

  check() {
    let readiness;

    try {
      readiness = RestoreAuthorizationReadinessValidator.validate(
        this.runtime
      );
    } catch {
      readiness = { ready: false, checks: {} };
    }

    return Object.freeze({
      component: "restore-authorization-runtime",
      ready: readiness.ready === true,
      state: this.runtime.state?.snapshot?.().state ?? "unknown",
      checks: readiness.checks,
      checkedAt: this.clock()
    });
  }

  assertHealthy() {
    const health = this.check();

    if (!health.ready) {
      throw new Error("Restore authorization runtime health check failed.");
    }

    return health;
  }
}
