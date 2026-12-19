
/*
 * BALABASE DATABASE BACKUP ALERT MANAGER
 * Version: 1.0.0
 *
 * Connects backup health inspection, health history,
 * alert policy and persistent alert history.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseBackupAlertPolicy
} from "./database-backup-alert-policy.js";

export class DatabaseBackupAlertManager {
  constructor(options = {}) {
    if (
      !options.monitor ||
      typeof options.monitor.inspect !== "function"
    ) {
      throw new TypeError(
        "A valid backup health monitor is required."
      );
    }

    if (
      !options.healthStore ||
      typeof options.healthStore.append !== "function" ||
      typeof options.healthStore.latest !== "function"
    ) {
      throw new TypeError(
        "A valid backup health store is required."
      );
    }

    if (
      !options.alertStore ||
      typeof options.alertStore.append !== "function"
    ) {
      throw new TypeError(
        "A valid backup alert store is required."
      );
    }

    this.monitor = options.monitor;
    this.healthStore = options.healthStore;
    this.alertStore = options.alertStore;

    this.policy =
      options.policy ?? new DatabaseBackupAlertPolicy();

    if (
      typeof this.policy.evaluate !== "function"
    ) {
      throw new TypeError(
        "A valid backup alert policy is required."
      );
    }

    this.running = false;
  }

  async evaluate() {
    if (this.running) {
      throw new Error(
        "A backup health evaluation is already running."
      );
    }

    this.running = true;

    try {
      const snapshot = await this.monitor.inspect();

      if (
        !snapshot ||
        !["healthy", "degraded", "critical"].includes(
          snapshot.status
        )
      ) {
        throw new Error(
          "Backup monitor returned an invalid health snapshot."
        );
      }

      const previousSnapshot =
        this.healthStore.latest();

      const storedSnapshot =
        this.healthStore.append(snapshot);

      const decisions = this.policy.evaluate(
        storedSnapshot,
        previousSnapshot
      );

      const storedAlerts = [];

      for (const decision of decisions) {
        storedAlerts.push(
          this.alertStore.append(decision)
        );
      }

      return {
        snapshot: storedSnapshot,
        alerts: storedAlerts,
        alertCount: storedAlerts.length
      };
    } finally {
      this.running = false;
    }
  }
}
