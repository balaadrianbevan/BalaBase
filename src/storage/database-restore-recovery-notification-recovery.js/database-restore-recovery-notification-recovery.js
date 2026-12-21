
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION RECOVERY
 * Version: 1.0.0
 *
 * Provides explicit recovery for notifications left in
 * processing state after a worker interruption.
 *
 * Recovery requires:
 * - Explicit operator confirmation
 * - A configured minimum processing age
 * - A coordinated outbox
 *
 * This component does not independently establish that
 * the previous worker has stopped.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationRecovery {
  constructor(options = {}) {
    const { coordinatedOutbox } = options;

    if (
      !coordinatedOutbox ||
      typeof coordinatedOutbox.recoverAbandonedProcessing !== "function"
    ) {
      throw new TypeError(
        "A coordinated outbox with recovery support is required"
      );
    }

    this.coordinatedOutbox = coordinatedOutbox;
  }

  recover(options = {}) {
    const {
      confirmed = false,
      minimumAgeMs = 5 * 60 * 1000,
      operatorReference
    } = options;

    if (confirmed !== true) {
      throw new Error(
        "Operator confirmation is required"
      );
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
      !Number.isFinite(minimumAgeMs) ||
      minimumAgeMs < 1
    ) {
      throw new RangeError(
        "minimumAgeMs must be a positive number"
      );
    }

    const result =
      this.coordinatedOutbox.recoverAbandonedProcessing({
        confirmed: true,
        minimumAgeMs
      });

    return {
      ...result,
      operatorReference,
      recoveredAt: Date.now()
    };
  }
}
