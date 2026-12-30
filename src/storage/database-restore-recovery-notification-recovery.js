
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION RECOVERY
 * Version: 1.2.0
 *
 * Explicit, authorized recovery of abandoned processing
 * notifications.
 *
 * This module does not independently prove that an old
 * worker has stopped. Operators must establish that fact.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationRecovery {
  constructor(options = {}) {
    const {
      coordinatedOutbox,
      authorization = null
    } = options;

    if (
      !coordinatedOutbox ||
      typeof coordinatedOutbox.recoverAbandonedProcessing !==
        "function"
    ) {
      throw new TypeError(
        "A coordinated outbox with recovery support is required"
      );
    }

    if (
      authorization !== null &&
      typeof authorization.authorize !== "function"
    ) {
      throw new TypeError(
        "authorization must provide authorize()"
      );
    }

    this.coordinatedOutbox = coordinatedOutbox;
    this.authorization = authorization;
  }

  recover(options = {}) {
    const {
      confirmed = false,
      minimumAgeMs = 5 * 60 * 1000,
      operatorReference
    } = options;

    if (confirmed !== true) {
      throw new Error("Operator confirmation is required");
    }

    if (
      typeof operatorReference !== "string" ||
      operatorReference.trim().length === 0
    ) {
      throw new TypeError(
        "A non-empty operatorReference is required"
      );
    }

    if (
      !Number.isSafeInteger(minimumAgeMs) ||
      minimumAgeMs < 1
    ) {
      throw new RangeError(
        "minimumAgeMs must be a positive number (safe integer)"
      );
    }

    const reference = operatorReference.trim();

    if (this.authorization) {
      const authorized = this.authorization.authorize({
        action: "notification.recover",
        operatorReference: reference,
        confirmed: true
      });

      if (authorized !== true) {
        throw new Error("Notification recovery is not authorized");
      }
    }

    const result =
      this.coordinatedOutbox.recoverAbandonedProcessing({
        confirmed: true,
        minimumAgeMs,
        operatorReference: reference
      });

    if (
      !result ||
      typeof result !== "object" ||
      !Array.isArray(result.notificationIds)
    ) {
      throw new Error(
        "Coordinated outbox returned an invalid recovery result"
      );
    }

    return {
      ...result,
      operatorReference: reference,
      recoveredAt: result.recoveredAt ?? Date.now()
    };
  }
}