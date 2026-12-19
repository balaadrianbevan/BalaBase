
/*
 * BALABASE DATABASE BACKUP ALERT POLICY
 * Version: 1.0.0
 *
 * Evaluates backup health snapshots and creates
 * deterministic alert decisions.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseBackupAlertPolicy {
  constructor(options = {}) {
    this.alertOnDegraded = options.alertOnDegraded ?? true;
    this.alertOnCritical = options.alertOnCritical ?? true;
    this.alertOnRecovery = options.alertOnRecovery ?? true;

    for (const [name, value] of Object.entries({
      alertOnDegraded: this.alertOnDegraded,
      alertOnCritical: this.alertOnCritical,
      alertOnRecovery: this.alertOnRecovery
    })) {
      if (typeof value !== "boolean") {
        throw new TypeError(`${name} must be a boolean.`);
      }
    }
  }

  evaluate(snapshot, previousSnapshot = null) {
    if (
      !snapshot ||
      !["healthy", "degraded", "critical"].includes(snapshot.status)
    ) {
      throw new TypeError("A valid health snapshot is required.");
    }

    if (
      previousSnapshot !== null &&
      (!previousSnapshot ||
        !["healthy", "degraded", "critical"].includes(
          previousSnapshot.status
        ))
    ) {
      throw new TypeError("Previous health snapshot is invalid.");
    }

    const alerts = [];

    if (
      snapshot.status === "critical" &&
      this.alertOnCritical
    ) {
      alerts.push({
        type: "backup_health_critical",
        severity: "critical",
        message: "Database backups are in a critical state.",
        healthStatus: snapshot.status
      });
    } else if (
      snapshot.status === "degraded" &&
      this.alertOnDegraded
    ) {
      alerts.push({
        type: "backup_health_degraded",
        severity: "warning",
        message: "Database backup health is degraded.",
        healthStatus: snapshot.status
      });
    }

    if (
      previousSnapshot &&
      previousSnapshot.status !== "healthy" &&
      snapshot.status === "healthy" &&
      this.alertOnRecovery
    ) {
      alerts.push({
        type: "backup_health_recovered",
        severity: "info",
        message: "Database backup health has recovered.",
        healthStatus: snapshot.status
      });
    }

    return alerts;
  }
}
