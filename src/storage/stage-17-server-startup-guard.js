/*
 * BALABASE STAGE 17 SERVER STARTUP GUARD
 * Version: 1.0.0
 *
 * Requires authorization readiness before route
 * activation.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17ServerStartupGuard {
  constructor(options = {}) {
    if (typeof options.assertReady !== "function") {
      throw new TypeError("Readiness assertion is required.");
    }

    if (typeof options.registerRoutes !== "function") {
      throw new TypeError("Route registration callback is required.");
    }

    this.assertReady = options.assertReady;
    this.registerRoutes = options.registerRoutes;
    this.lifecycle = options.lifecycle || null;
    this.started = false;
  }

  async start(app) {
    if (this.started) {
      throw new Error("Stage 17 server integration already started.");
    }

    await this.assertReady();

    let lifecycleStarted = false;

    try {
      if (this.lifecycle?.start) {
        await this.lifecycle.start();
        lifecycleStarted = true;
      }

      const registration = await this.registerRoutes(app);

      this.started = true;

      return Object.freeze({
        started: true,
        registration
      });
    } catch (error) {
      if (lifecycleStarted) {
        await this.lifecycle.close().catch(() => {});
      }

      throw error;
    }
  }
}
