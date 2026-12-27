
/*
 * BALABASE DATABASE RESTORE RECOVERY ALERT POLICY
 * Version: 1.0.0
 *
 * Controls which recovery health conditions generate alerts.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const DEFAULT_CODES = [
  "UNRESOLVED_RESTORE_OPERATIONS",
  "DESTINATION_LOCKED",
  "AUDIT_INTEGRITY_FAILED",
  "JOURNAL_CHECK_FAILED",
  "LOCK_CHECK_FAILED",
  "AUDIT_CHECK_FAILED"
];

export class DatabaseRestoreRecoveryAlertPolicy {
  constructor(options = {}) {
    const {
      enabled = true,
      alertCodes = DEFAULT_CODES,
      alertOnRecovery = true
    } = options;

    if (!Array.isArray(alertCodes)) {
      throw new TypeError("alertCodes must be an array");
    }

    for (const code of alertCodes) {
      if (
        typeof code !== "string" ||
        code.trim() === ""
      ) {
        throw new TypeError("Invalid alert code");
      }
    }

    this.enabled = Boolean(enabled);
    this.alertCodes = [...new Set(alertCodes)];
    this.alertOnRecovery = Boolean(alertOnRecovery);

    Object.freeze(this.alertCodes);
  }

  shouldAlert(report) {
    if (!this.enabled || !report || typeof report !== "object") {
      return false;
    }

    if (report.healthy !== false || !Array.isArray(report.issues)) {
      return false;
    }

    return report.issues.some(issue =>
      this.alertCodes.includes(issue.code)
    );
  }

  toJSON() {
    return {
      enabled: this.enabled,
      alertCodes: [...this.alertCodes],
      alertOnRecovery: this.alertOnRecovery
    };
  }
}
