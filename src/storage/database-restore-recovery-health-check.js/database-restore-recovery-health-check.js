
/*
 * BALABASE DATABASE RESTORE RECOVERY HEALTH CHECK
 * Version: 1.0.0
 *
 * Checks unresolved operations, destination locks,
 * and recovery audit integrity.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryHealthCheck {
  constructor(options = {}) {
    const {
      journal,
      lock,
      auditStore
    } = options;

    if (
      !journal ||
      typeof journal.getIncompleteOperations !== "function"
    ) {
      throw new TypeError("Valid journal is required");
    }

    if (
      !lock ||
      typeof lock.isLocked !== "function"
    ) {
      throw new TypeError("Valid lock manager is required");
    }

    if (
      !auditStore ||
      typeof auditStore.verify !== "function"
    ) {
      throw new TypeError("Valid audit store is required");
    }

    this.journal = journal;
    this.lock = lock;
    this.auditStore = auditStore;
  }

  check(options = {}) {
    const destinationPath = options.destinationPath;

    if (
      typeof destinationPath !== "string" ||
      destinationPath.trim() === ""
    ) {
      throw new TypeError("destinationPath is required");
    }

    const issues = [];
    let incompleteOperations = [];
    let destinationLocked = false;
    let auditIntegrity = null;

    try {
      incompleteOperations =
        this.journal.getIncompleteOperations();
      
      if (!Array.isArray(incompleteOperations)) {
        throw new Error(
          "Journal returned an invalid operation list"
        );
      }

      if (incompleteOperations.length > 0) {
        issues.push({
          code: "UNRESOLVED_RESTORE_OPERATIONS",
          count: incompleteOperations.length
        });
      }
    } catch (error) {
      issues.push({
        code: "JOURNAL_CHECK_FAILED",
        message: error.message
      });
    }

    try {
      destinationLocked =
        this.lock.isLocked(destinationPath) === true;

      if (destinationLocked) {
        issues.push({
          code: "DESTINATION_LOCKED"
        });
      }
    } catch (error) {
      issues.push({
        code: "LOCK_CHECK_FAILED",
        message: error.message
      });
    }

    try {
      auditIntegrity = this.auditStore.verify();

      if (
        !auditIntegrity ||
        auditIntegrity.valid !== true
      ) {
        issues.push({
          code: "AUDIT_INTEGRITY_FAILED",
          reason: auditIntegrity?.reason ?? "Unknown"
        });
      }
    } catch (error) {
      issues.push({
        code: "AUDIT_CHECK_FAILED",
        message: error.message
      });
    }

    return {
      healthy: issues.length === 0,
      status: issues.length === 0 ? "healthy" : "degraded",
      checkedAt: new Date().toISOString(),
      destinationPath,
      unresolvedOperationCount:
        incompleteOperations.length,
      destinationLocked,
      auditIntegrity,
      issues
    };
  }
}
