/*
 * BALABASE AUTHORIZATION LIFECYCLE CONTROLLER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationLifecycleController {
  constructor(options = {}) {
    if (!options.healthProbe || typeof options.healthProbe.check !== "function") {
      throw new TypeError("healthProbe.check is required");
    }

    this.healthProbe = options.healthProbe;
    this.state = "stopped";
  }

  start() {
    if (this.state !== "stopped") {
      throw new Error("Authorization lifecycle is not stopped");
    }

    const health = this.healthProbe.check();

    if (!health.ready) {
      throw new Error("Authorization lifecycle is not ready");
    }

    this.state = "running";
    return true;
  }

  assertRunning() {
    if (this.state !== "running") {
      throw new Error("Authorization lifecycle is unavailable");
    }

    return true;
  }

  stop() {
    this.state = "stopped";
  }

  getState() {
    return this.state;
  }
}
