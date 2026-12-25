/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME CONTROLLER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { RestoreAuthorizationRuntimeHealthService }
  from "./runtime-health-service.js";

export class RestoreAuthorizationRuntimeController {
  constructor({ runtime, clock = Date.now } = {}) {
    if (!runtime?.state) {
      throw new TypeError("A valid runtime is required.");
    }

    this.runtime = runtime;
    this.health = new RestoreAuthorizationRuntimeHealthService({
      runtime,
      clock
    });
  }

  readiness() {
    return this.health.check();
  }

  assertReady() {
    return this.health.assertHealthy();
  }

  getAuthorizationLifecycle() {
    this.assertReady();

    return this.runtime.authorization.authorizationLifecycle;
  }

  getRestoreEnforcer() {
    this.assertReady();

    const enforcer = this.runtime.authorization.restoreEnforcer;

    if (!enforcer) {
      throw new Error("Restore authorization enforcer is unavailable.");
    }

    return enforcer;
  }
}
