
/*
 * BALABASE DATABASE BACKUP ALERT DEDUPLICATOR
 * Version: 1.0.0
 *
 * Suppresses repeated alerts within a configurable
 * cooldown period.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseBackupAlertDeduplicator {
  constructor(options = {}) {
    this.cooldownMs = options.cooldownMs ?? 15 * 60 * 1000;

    if (
      !Number.isSafeInteger(this.cooldownMs) ||
      this.cooldownMs < 0
    ) {
      throw new TypeError(
        "cooldownMs must be a non-negative safe integer."
      );
    }

    this.lastEmitted = new Map();
  }

  validate(alert, now) {
    if (
      !alert ||
      typeof alert !== "object" ||
      typeof alert.type !== "string" ||
      alert.type.trim() === ""
    ) {
      throw new TypeError("A valid alert is required.");
    }

    if (
      !Number.isSafeInteger(now) ||
      now < 0
    ) {
      throw new TypeError(
        "now must be a non-negative safe integer."
      );
    }
  }

  key(alert) {
    return `${alert.type}:${alert.severity ?? "unspecified"}`;
  }

  shouldSuppress(alert, now = Date.now()) {
    this.validate(alert, now);

    const previous = this.lastEmitted.get(
      this.key(alert)
    );

    if (previous === undefined) {
      return false;
    }

    if (now < previous) {
      return true;
    }

    return now - previous < this.cooldownMs;
  }

  record(alert, now = Date.now()) {
    this.validate(alert, now);

    this.lastEmitted.set(
      this.key(alert),
      now
    );

    return {
      key: this.key(alert),
      emittedAt: now
    };
  }

  clear(alert) {
    if (alert === undefined) {
      this.lastEmitted.clear();
      return;
    }

    this.lastEmitted.delete(this.key(alert));
  }

  size() {
    return this.lastEmitted.size;
  }
}
