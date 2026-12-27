/*
 * BALABASE STAGE 17 AUTHORIZATION HEALTH ENDPOINT
 * Version: 1.0.0
 *
 * Exposes dependency readiness without revealing
 * sensitive authorization or identity information.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationHealthEndpoint {
  constructor(options = {}) {
    if (
      !options.readiness ||
      typeof options.readiness.check !== "function"
    ) {
      throw new TypeError("Runtime readiness checker is required.");
    }

    this.readiness = options.readiness;
  }

  handle() {
    return async (request, response) => {
      try {
        const result = await this.readiness.check();

        return response
          .status(result.ready ? 200 : 503)
          .json({
            success: result.ready,
            component: "stage-17-authorization",
            ready: result.ready,
            checks: result.checks,
            failed: result.failed
          });
      } catch {
        return response.status(503).json({
          success: false,
          component: "stage-17-authorization",
          ready: false
        });
      }
    };
  }
}
