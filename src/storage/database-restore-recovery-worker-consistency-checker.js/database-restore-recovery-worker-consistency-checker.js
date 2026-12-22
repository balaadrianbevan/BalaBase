/*
 * BALABASE WORKER CONSISTENCY CHECKER
 * Version: 1.0.0
 *
 * Compares worker execution, heartbeat and notification state.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryWorkerConsistencyChecker {
  assess(options = {}) {
    const {
      execution,
      heartbeat,
      notification
    } = options;

    const reasons = [];

    if (!execution || typeof execution !== "object") {
      reasons.push("execution-record-missing");
    }

    if (!heartbeat || typeof heartbeat !== "object") {
      reasons.push("heartbeat-missing");
    }

    if (!notification || typeof notification !== "object") {
      reasons.push("notification-record-missing");
    }

    if (reasons.length > 0) {
      return {
        consistent: false,
        reasons,
        assessedAt: Date.now()
      };
    }

    if (
      execution.executionId &&
      heartbeat.executionId &&
      execution.executionId !== heartbeat.executionId
    ) {
      reasons.push("execution-heartbeat-mismatch");
    }

    if (
      execution.notificationId &&
      execution.notificationId !== notification.id
    ) {
      reasons.push("execution-notification-mismatch");
    }

    if (
      execution.status === "running" &&
      notification.status === "sent"
    ) {
      reasons.push("running-execution-for-sent-notification");
    }

    if (
      execution.status === "completed" &&
      notification.status === "processing"
    ) {
      reasons.push("completed-execution-still-processing");
    }

    return {
      consistent: reasons.length === 0,
      reasons,
      executionId: execution.executionId ?? null,
      notificationId: notification.id ?? null,
      assessedAt: Date.now()
    };
  }
}
