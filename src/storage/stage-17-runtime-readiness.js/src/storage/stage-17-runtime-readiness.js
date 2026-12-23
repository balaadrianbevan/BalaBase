/*
 * BALABASE STAGE 17 RUNTIME READINESS
 * Version: 1.0.0
 *
 * Verifies required restore authorization
 * dependencies before runtime activation.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RuntimeReadiness {
  constructor(options = {}) {
    this.dependencies = options.dependencies || {};
  }

  async check() {
    const checks = {
      principalResolver:
        typeof this.dependencies.principalResolver?.resolve === "function",

      contextFactory:
        typeof this.dependencies.contextFactory?.create === "function",

      authorizationLifecycle:
        typeof this.dependencies.authorizationLifecycle?.authorize === "function",

      restoreCoordinator:
        typeof this.dependencies.restoreCoordinator?.restore === "function",

      restoreAdapter:
        typeof this.dependencies.restoreAdapter?.restore === "function"
    };

    const failed = Object.entries(checks)
      .filter(([, ready]) => ready !== true)
      .map(([name]) => name);

    return Object.freeze({
      ready: failed.length === 0,
      checks: Object.freeze(checks),
      failed: Object.freeze(failed)
    });
  }

  async assertReady() {
    const result = await this.check();

    if (!result.ready) {
      throw new Error(
        `Stage 17 runtime is not ready: ${result.failed.join(", ")}`
      );
    }

    return result;
  }
}
