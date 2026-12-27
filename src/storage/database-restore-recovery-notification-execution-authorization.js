
/*
 * BALABASE NOTIFICATION EXECUTION AUTHORIZATION
 * Version: 1.0.0
 *
 * Checks worker execution permissions against
 * trusted authorization decisions.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationExecutionAuthorization {
  constructor(options = {}) {
    if (
      !options.validator ||
      typeof options.validator.validate !== "function"
    ) {
      throw new TypeError("Authorization validator required");
    }

    this.validator = options.validator;
  }

  assess(decision, worker = {}) {
    const result = this.validator.validate(decision, {
      principalId: worker.principalId,
      action: "notification.worker.execute",
      resourceId: worker.resourceId
    });

    return {
      authorized: result.valid,
      reasons: result.reasons,
      workerId: worker.principalId ?? null,
      resourceId: worker.resourceId ?? null,
      assessedAt: Date.now()
    };
  }
}
