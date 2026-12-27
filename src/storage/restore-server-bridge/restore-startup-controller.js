/*
 * BALABASE RESTORE STARTUP CONTROLLER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreStartupController {
  constructor(options = {}) {
    if (
      typeof options.start !== "function" ||
      typeof options.health !== "function"
    ) {
      throw new TypeError("Startup and health functions are required");
    }

    this.startRuntime = options.start;
    this.inspectHealth = options.health;
    this.started = false;
  }

  async start() {
    if (this.started) {
      return true;
    }

    await this.startRuntime();

    const health = await this.inspectHealth();

    if (health?.healthy !== true) {
      throw new Error("Restore runtime health verification failed");
    }

    this.started = true;
    return true;
  }

  isReady() {
    return this.started;
  }
}
