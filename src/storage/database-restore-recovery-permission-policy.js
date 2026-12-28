/*
 * BALABASE RECOVERY PERMISSION POLICY
 * Version: 1.1.0
 *
 * Defines explicit permission requirements.
 * Unknown permissions are denied.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryPermissionPolicy {
  constructor(options = {}) {
    this.permissions = new Set(
      options.permissions ?? [
        "database.restore",
        "platform.database.restore",
        "database.recovery.assess",
        "database.recovery.execute",
        "notification.worker.execute",
        "notification.recovery.assess"
      ]
    );

    for (const permission of this.permissions) {
      if (
        typeof permission !== "string" ||
        !permission.trim()
      ) {
        throw new TypeError("Invalid permission entry");
      }
    }
  }

  allows(action) {
    if (
      typeof action !== "string" ||
      !action.trim()
    ) {
      return false;
    }

    return this.permissions.has(action);
  }

  assess(action) {
    const allowed = this.allows(action);

    return {
      allowed,
      action,
      defaultPolicy: "deny",
      assessedAt: Date.now()
    };
  }
}
