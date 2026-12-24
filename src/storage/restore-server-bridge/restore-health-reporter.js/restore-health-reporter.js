/*
 * BALABASE RESTORE HEALTH REPORTER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreHealthReporter {
  constructor(options = {}) {
    if (typeof options.inspect !== "function") {
      throw new TypeError("Health inspection function is required");
    }

    this.inspect = options.inspect;
    this.lastResult = null;
  }

  async check() {
    try {
      const result = await this.inspect();

      this.lastResult = Object.freeze({
        healthy: result?.healthy === true,
        checkedAt: Date.now(),
        checks: Array.isArray(result?.checks)
          ? result.checks
          : []
      });
    } catch {
      this.lastResult = Object.freeze({
        healthy: false,
        checkedAt: Date.now(),
        checks: []
      });
    }

    return this.lastResult;
  }

  snapshot() {
    return this.lastResult;
  }
}
