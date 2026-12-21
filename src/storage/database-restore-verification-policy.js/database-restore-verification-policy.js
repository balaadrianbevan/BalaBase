
/*
 * BALABASE DATABASE RESTORE VERIFICATION POLICY
 * Version: 1.0.0
 *
 * Defines the checks required before a restored database
 * can be accepted as successfully restored.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreVerificationPolicy {
  constructor(options = {}) {
    const {
      requiredTables = [
        "database_collections",
        "database_records"
      ],
      requireIntegrityCheck = true,
      requireForeignKeyCheck = true,
      requireStableFingerprint = true
    } = options;

    if (!Array.isArray(requiredTables)) {
      throw new TypeError("requiredTables must be an array");
    }

    for (const table of requiredTables) {
      if (
        typeof table !== "string" ||
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)
      ) {
        throw new TypeError("Invalid required table name");
      }
    }

    this.requiredTables = [...new Set(requiredTables)];
    this.requireIntegrityCheck = Boolean(requireIntegrityCheck);
    this.requireForeignKeyCheck = Boolean(requireForeignKeyCheck);
    this.requireStableFingerprint = Boolean(
      requireStableFingerprint
    );

    Object.freeze(this.requiredTables);
  }

  toJSON() {
    return {
      requiredTables: [...this.requiredTables],
      requireIntegrityCheck: this.requireIntegrityCheck,
      requireForeignKeyCheck: this.requireForeignKeyCheck,
      requireStableFingerprint: this.requireStableFingerprint
    };
  }
}
