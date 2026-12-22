
/*
 * BALABASE RESTORE REQUEST SECURITY VALIDATOR
 * Version: 1.0.0
 *
 * Validates restore request security boundaries.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryRestoreRequestSecurityValidator {
  validate(options = {}) {
    const reasons = [];

    if (options.explicitlyRequested !== true) {
      reasons.push("explicit-request-required");
    }

    if (
      typeof options.destinationPath !== "string" ||
      !options.destinationPath.trim()
    ) {
      reasons.push("destination-required");
    }

    if (
      typeof options.backupPath !== "string" ||
      !options.backupPath.trim()
    ) {
      reasons.push("backup-required");
    }

    if (
      options.authorizationVerified !== true
    ) {
      reasons.push("authorization-required");
    }

    if (
      options.integrityVerified !== true
    ) {
      reasons.push("integrity-verification-required");
    }

    return {
      valid: reasons.length === 0,
      reasons,
      checkedAt: Date.now()
    };
  }
}
