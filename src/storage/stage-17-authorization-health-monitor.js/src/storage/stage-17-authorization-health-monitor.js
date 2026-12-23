/*
 * BALABASE AUTHORIZATION HEALTH MONITOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationHealthMonitor {
  constructor(options = {}) {
    if (
      !options.healthCheck ||
      typeof options.healthCheck.check !== "function"
    ) {
      throw new TypeError("Health check is required");
    }

    this.healthCheck = options.healthCheck;
    this.clock = options.clock ?? Date.now;
    this.lastResult = null;
  }

  async inspect() {
    const checkedAt = this.clock();

    if (!Number.isSafeInteger(checkedAt)) {
      throw new Error("Invalid health monitor clock");
    }

    let result;

    try {
      result = await this.healthCheck.check();
    } catch {
      result = {
        healthy: false,
        reason: "HEALTH_CHECK_FAILED"
      };
    }

    const healthy = result?.healthy === true;

    this.lastResult = Object.freeze({
      component: "stage-17-authorization",
      healthy,
      checkedAt,
      details: result
    });

    return this.lastResult;
  }

  getLastResult() {
    return this.lastResult;
  }
}
