/*
 * BALABASE AUTHORIZATION HEALTH PROBE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { AuthorizationReadinessValidator } from "./authorization-readiness-validator.js";

export class AuthorizationHealthProbe {
  constructor(dependencies = {}) {
    this.dependencies = dependencies;
  }

  check() {
    try {
      AuthorizationReadinessValidator.validate(this.dependencies);

      return Object.freeze({
        ready: true,
        component: "restore-authorization"
      });
    } catch {
      return Object.freeze({
        ready: false,
        component: "restore-authorization"
      });
    }
  }
}
