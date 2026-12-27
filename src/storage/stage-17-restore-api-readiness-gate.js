/*
 * BALABASE STAGE 17 RESTORE API READINESS GATE
 * Version: 1.0.0
 *
 * Prevents API activation when required security
 * and restore dependencies are unavailable.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreApiReadinessGate {
  constructor(options = {}) {
    if (typeof options.check !== "function") {
      throw new TypeError("Readiness checker is required.");
    }

    this.checkReadiness = options.check;
  }

  async assertReady() {
    const result = await this.checkReadiness();

    if (!result || result.ready !== true) {
      throw new Error("Restore API dependencies are not ready.");
    }

    return Object.freeze({
      ready: true
    });
  }

  middleware() {
    return async (request, response, next) => {
      try {
        await this.assertReady();
        return next();
      } catch {
        return response.status(503).json({
          success: false,
          error: "Restore service is unavailable."
        });
      }
    };
  }
}
