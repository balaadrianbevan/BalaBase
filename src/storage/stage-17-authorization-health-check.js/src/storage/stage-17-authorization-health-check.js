/*
 * BALABASE AUTHORIZATION HEALTH CHECK
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationHealthCheck {
  constructor(options = {}) {
    this.dependencies = {
      lifecycle: options.lifecycle,
      auditStore: options.auditStore,
      replayStore: options.replayStore,
      revocationStore: options.revocationStore
    };
  }

  async check() {
    const results = {};

    for (const [name, dependency] of Object.entries(
      this.dependencies
    )) {
      if (!dependency) {
        results[name] = {
          healthy: false,
          reason: "MISSING_DEPENDENCY"
        };
        continue;
      }

      const method =
        typeof dependency.checkConnection === "function"
          ? dependency.checkConnection
          : typeof dependency.checkHealth === "function"
            ? dependency.checkHealth
            : null;

      if (!method) {
        results[name] = {
          healthy: false,
          reason: "HEALTH_METHOD_UNAVAILABLE"
        };
        continue;
      }

      try {
        const result = await method.call(dependency);

        results[name] = {
          healthy: result === true ||
            result?.healthy === true,
          reason: null
        };
      } catch {
        results[name] = {
          healthy: false,
          reason: "HEALTH_CHECK_FAILED"
        };
      }
    }

    const healthy = Object.values(results).every(
      result => result.healthy === true
    );

    return Object.freeze({
      component: "restore-authorization",
      healthy,
      checkedAt: Date.now(),
      dependencies: Object.freeze(results)
    });
  }
}
