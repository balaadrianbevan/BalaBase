
/*
 * BALABASE DATABASE BACKUP ALERT MANAGER
 * Version: 1.2.0
 *
 * Integrates health monitoring, alert policy,
 * persistent alert history and deduplication.
 *
 * Recovery clears previous failure cooldowns,
 * allowing a new failure episode to alert again.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseBackupAlertPolicy
} from "./database-backup-alert-policy.js";

import {
  DatabaseBackupAlertDeduplicator
} from "./database-backup-alert-deduplicator.js";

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
      options.policy ??
      new DatabaseBackupAlertPolicy();

    this.deduplicator =
      options.deduplicator ??
      new DatabaseBackupAlertDeduplicator();

    if (
      typeof this.policy.evaluate !== "function"
    ) {
      throw new TypeError(
        "A valid backup alert policy is required."
      );
    }

    if (
      typeof this.deduplicator.shouldSuppress !== "function" ||
      typeof this.deduplicator.record !== "function" ||
      typeof this.deduplicator.clear !== "function"
    ) {
      throw new TypeError(
        "A valid alert deduplicator is required."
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

      const recovered = decisions.some(
        decision =>
          decision.type === "backup_health_recovered"
      );

      /*
       * A confirmed recovery ends the previous
       * failure episode. Clear its cooldown keys
       * before processing the new alert decisions.
       */
      if (recovered) {
        this.deduplicator.clear({
          type: "backup_health_critical",
          severity: "critical"
        });

        this.deduplicator.clear({
          type: "backup_health_degraded",
          severity: "warning"
        });
      }

      const storedAlerts = [];
      let suppressedCount = 0;

      for (const decision of decisions) {
        if (
          this.deduplicator.shouldSuppress(decision)
        ) {
          suppressedCount++;
          continue;
        }

        const storedAlert =
          this.alertStore.append(decision);

        this.deduplicator.record(decision);

        storedAlerts.push(storedAlert);
      }

      return {
        snapshot: storedSnapshot,
        alerts: storedAlerts,
        alertCount: storedAlerts.length,
        suppressedCount
      };
    } finally {
      this.running = false;
    }
  }
}
