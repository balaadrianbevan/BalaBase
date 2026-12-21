
/*
 * BALABASE DATABASE RESTORE RECOVERY HEALTH MONITOR
 * Version: 1.0.0
 *
 * Produces operational health reports and maintains
 * a history of health-check results in memory.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryHealthMonitor {
  constructor(options = {}) {
    if (
      !options.healthCheck ||
      typeof options.healthCheck.check !== "function"
    ) {
      throw new TypeError(
        "A valid healthCheck service is required"
      );
    }

    const historyLimit = options.historyLimit ?? 100;

    if (
      !Number.isInteger(historyLimit) ||
      historyLimit < 1 ||
      historyLimit > 10000
    ) {
      throw new RangeError(
        "historyLimit must be between 1 and 10000"
      );
    }

    this.healthCheck = options.healthCheck;
    this.historyLimit = historyLimit;
    this.history = [];
  }

  run(options = {}) {
    const report = this.healthCheck.check(options);

    if (
      !report ||
      typeof report.healthy !== "boolean"
    ) {
      throw new Error(
        "Health check returned an invalid report"
      );
    }

    const entry = {
      ...report,
      monitorRecordedAt: new Date().toISOString()
    };

    this.history.push(entry);

    if (this.history.length > this.historyLimit) {
      this.history.splice(
        0,
        this.history.length - this.historyLimit
      );
    }

    return entry;
  }

  getLatest() {
    return this.history.at(-1) ?? null;
  }

  getHistory() {
    return this.history.map(entry => ({
      ...entry,
      issues: entry.issues.map(issue => ({ ...issue }))
    }));
  }

  getSummary() {
    const total = this.history.length;

    const healthy = this.history.filter(
      entry => entry.healthy
    ).length;

    return {
      totalChecks: total,
      healthyChecks: healthy,
      degradedChecks: total - healthy,
      latestStatus:
        this.getLatest()?.status ?? "not-checked"
    };
  }

  clearHistory() {
    this.history = [];
  }
}
