/*
 * BALABASE DELIVERY CONFLICT DETECTOR
 * Version: 1.0.0
 *
 * Detects conflicting delivery claims and evidence.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryDeliveryConflictDetector {
  inspect(options = {}) {
    const {
      notification,
      activeExecutions = [],
      evidence = []
    } = options;

    if (!notification || typeof notification.id !== "string") {
      throw new TypeError("Valid notification is required");
    }

    if (!Array.isArray(activeExecutions) ||
        !Array.isArray(evidence)) {
      throw new TypeError("Execution and evidence must be arrays");
    }

    const matchingExecutions = activeExecutions.filter(
      item => item &&
        item.notificationId === notification.id &&
        item.status === "running"
    );

    const matchingEvidence = evidence.filter(
      item => item &&
        item.notificationId === notification.id
    );

    const reasons = [];

    if (matchingExecutions.length > 1) {
      reasons.push("multiple-active-executions");
    }

    if (
      notification.status === "sent" &&
      matchingExecutions.length > 0
    ) {
      reasons.push("sent-notification-has-active-execution");
    }

    const acknowledgements = matchingEvidence.filter(
      item => item.type === "provider-acknowledged"
    );

    if (
      acknowledgements.length > 0 &&
      notification.status === "pending"
    ) {
      reasons.push("acknowledged-notification-still-pending");
    }

    return {
      conflict: reasons.length > 0,
      notificationId: notification.id,
      reasons,
      activeExecutionCount: matchingExecutions.length,
      evidenceCount: matchingEvidence.length,
      assessedAt: Date.now()
    };
  }
}
