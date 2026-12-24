/*
 * BALABASE STAGE 17 SERVER INTEGRATION HEALTH
 * Version: 1.0.0
 *
 * Combines API and runtime readiness checks
 * without disclosing sensitive dependency data.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17ServerIntegrationHealth {
  constructor(options = {}) {
    if (typeof options.checkRuntime !== "function") {
      throw new TypeError("Runtime health checker is required.");
    }

    if (typeof options.checkApi !== "function") {
      throw new TypeError("API health checker is required.");
    }

    this.checkRuntime = options.checkRuntime;
    this.checkApi = options.checkApi;
  }

  async check() {
    const [runtime, api] = await Promise.allSettled([
      this.checkRuntime(),
      this.checkApi()
    ]);

    const runtimeReady =
      runtime.status === "fulfilled" &&
      runtime.value?.ready === true;

    const apiReady =
      api.status === "fulfilled" &&
      api.value?.ready === true;

    return Object.freeze({
      ready: runtimeReady && apiReady,
      components: Object.freeze({
        runtime: runtimeReady,
        api: apiReady
      })
    });
  }
}
