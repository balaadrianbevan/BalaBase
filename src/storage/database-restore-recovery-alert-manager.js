
/*
 * BALABASE DATABASE RESTORE RECOVERY ALERT MANAGER
 * Version: 1.1.0
 *
 * Supports persistent incident state and restart-safe
 * duplicate alert suppression.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAlertManager {
  constructor(options = {}) {
    const {
      healthMonitor,
      policy,
      notifier,
      eventRecorder,
      incidentStore = null
    } = options;

    if (
      !healthMonitor ||
      typeof healthMonitor.run !== "function"
    ) {
      throw new TypeError("Valid healthMonitor is required");
    }

    if (
      !policy ||
      typeof policy.shouldAlert !== "function"
    ) {
      throw new TypeError("Valid alert policy is required");
    }

    if (
      !notifier ||
      typeof notifier.notify !== "function"
    ) {
      throw new TypeError("Valid notifier is required");
    }

    if (
      !eventRecorder ||
      typeof eventRecorder.record !== "function"
    ) {
      throw new TypeError("Valid eventRecorder is required");
    }

    if (
      incidentStore !== null &&
      (
        typeof incidentStore.getActiveIncident !== "function" ||
        typeof incidentStore.activate !== "function" ||
        typeof incidentStore.resolve !== "function"
      )
    ) {
      throw new TypeError("Invalid incidentStore");
    }

    this.healthMonitor = healthMonitor;
    this.policy = policy;
    this.notifier = notifier;
    this.eventRecorder = eventRecorder;
    this.incidentStore = incidentStore;

    this.activeIncidentKey =
      incidentStore?.getActiveIncident()?.incidentKey ?? null;
  }

  getIncidentKey(report) {
    const codes = report.issues
      .map(issue => issue.code)
      .filter(code => typeof code === "string")
      .sort();

    return codes.join("|");
  }

  async check(options = {}) {
    const report = this.healthMonitor.run(options);
    const shouldAlert = this.policy.shouldAlert(report);

    if (!shouldAlert) {
      if (
        report.healthy === true &&
        this.activeIncidentKey !== null &&
        this.policy.alertOnRecovery === true
      ) {
        const previousKey = this.activeIncidentKey;

        await this.notifier.notify({
          type: "recovery-restored",
          status: "healthy",
          destinationPath: report.destinationPath,
          message:
            "Database restore recovery health has been restored."
        });

        this.eventRecorder.record({
          eventType: "recovery-health-restored",
          operationId: "recovery-health-monitor",
          outcome: "healthy",
          details: {
            previousIncidentKey: previousKey
          }
        });

        this.incidentStore?.resolve({
          incidentKey: previousKey
        });

        this.activeIncidentKey = null;

        return {
          report,
          alertSent: true,
          alertType: "recovery-restored"
        };
      }

      return {
        report,
        alertSent: false,
        alertType: null
      };
    }

    const incidentKey = this.getIncidentKey(report);

    if (incidentKey === this.activeIncidentKey) {
      return {
        report,
        alertSent: false,
        alertType: null,
        duplicateSuppressed: true
      };
    }

    await this.notifier.notify({
      type: "recovery-degraded",
      status: "degraded",
      destinationPath: report.destinationPath,
      issueCodes: report.issues.map(issue => issue.code),
      message:
        "Database restore recovery health is degraded."
    });

    this.eventRecorder.record({
      eventType: "recovery-health-degraded",
      operationId: "recovery-health-monitor",
      outcome: "degraded",
      details: {
        incidentKey,
        issueCodes: report.issues.map(issue => issue.code)
      }
    });

    if (this.activeIncidentKey !== null) {
      this.incidentStore?.resolve({
        incidentKey: this.activeIncidentKey
      });
    }

    this.incidentStore?.activate({
      incidentKey,
      issueCodes: report.issues.map(issue => issue.code),
      destinationPath: report.destinationPath ?? null
    });

    this.activeIncidentKey = incidentKey;

    return {
      report,
      alertSent: true,
      alertType: "recovery-degraded"
    };
  }

  getActiveIncident() {
    if (this.incidentStore) {
      return this.incidentStore.getActiveIncident();
    }

    return this.activeIncidentKey;
  }
}
