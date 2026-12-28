/*
 * BALABASE RUNTIME HEALTH PROBE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RuntimeHealthProbe {
  constructor(options = {}) {
    this.checks = options.checks ?? [];

    if (!Array.isArray(this.checks)) {
      throw new TypeError("Health checks must be an array");
    }

    for (const check of this.checks) {
      if (typeof check !== "function") {
        throw new TypeError("Every health check must be a function");
      }
    }
  }

  async inspect() {
    const results = [];

    for (let index = 0; index < this.checks.length; index += 1) {
      try {
        const result = await this.checks[index]();

        results.push({
          index,
          healthy: result === true
        });
      } catch {
        results.push({
          index,
          healthy: false
        });
      }
    }

    return Object.freeze({
      healthy: results.every((item) => item.healthy),
      checks: results
    });
  }
}
