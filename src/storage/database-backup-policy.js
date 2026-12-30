/*
 * BALABASE DATABASE BACKUP POLICY
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { resolve } from "node:path";

export class DatabaseBackupPolicy {
  constructor(options = {}) {
    const {
      enabled = true,
      remoteRequired = false,
      backupDirectory,
      intervalMs = 24 * 60 * 60 * 1000,
      keepLast = 10,
      maxAgeDays = 30,
      rate = 100
    } = options;

    if (typeof remoteRequired !== "boolean") {
      throw new TypeError("remoteRequired must be a boolean.");
    }

    if (typeof enabled !== "boolean") {
      throw new TypeError("enabled must be a boolean.");
    }

    if (
      typeof backupDirectory !== "string" ||
      backupDirectory.trim() === ""
    ) {
      throw new TypeError("backupDirectory is required.");
    }

    if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000) {
      throw new TypeError("intervalMs must be at least 1000.");
    }

    if (!Number.isInteger(keepLast) || keepLast < 1) {
      throw new TypeError("keepLast must be at least 1.");
    }

    if (
      typeof maxAgeDays !== "number" ||
      !Number.isFinite(maxAgeDays) ||
      maxAgeDays < 1
    ) {
      throw new TypeError("maxAgeDays must be at least 1.");
    }

    if (!Number.isInteger(rate) || rate < 1 || rate > 10000) {
      throw new TypeError("rate must be between 1 and 10000.");
    }

    this.enabled = enabled;
    this.remoteRequired = remoteRequired;
    this.backupDirectory = resolve(backupDirectory);
    this.intervalMs = intervalMs;
    this.keepLast = keepLast;
    this.maxAgeDays = maxAgeDays;
    this.rate = rate;

    Object.freeze(this);
  }

  toJSON() {
    return {
      enabled: this.enabled,
      remoteRequired: this.remoteRequired,
      backupDirectory: this.backupDirectory,
      intervalMs: this.intervalMs,
      keepLast: this.keepLast,
      maxAgeDays: this.maxAgeDays,
      rate: this.rate
    };
  }
}
