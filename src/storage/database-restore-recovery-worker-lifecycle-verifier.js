/*
 * BALABASE WORKER LIFECYCLE VERIFIER
 * Version: 1.0.0
 *
 * Validates worker execution lifecycle transitions.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const TERMINAL_STATUSES = new Set([
  "completed",
  "failed",
  "stopped"
]);

export class DatabaseRestoreRecoveryWorkerLifecycleVerifier {
  verify(options = {}) {
    const {
      execution,
      heartbeat,
      lock
    } = options;

    const reasons = [];

    if (!execution || typeof execution !== "object") {
      reasons.push("execution-missing");
    }

    if (!heartbeat || typeof heartbeat !== "object") {
      reasons.push("heartbeat-missing");
    }

    if (!lock || typeof lock !== "object") {
      reasons.push("lock-inspection-missing");
    }

    if (reasons.length > 0) {
      return {
        valid: false,
        reasons
      };
    }

    if (
      typeof execution.executionId !== "string" ||
      !execution.executionId
    ) {
      reasons.push("execution-id-invalid");
    }

    if (
      heartbeat.executionId &&
      heartbeat.executionId !== execution.executionId
    ) {
      reasons.push("heartbeat-execution-mismatch");
    }

    if (
      execution.status === "running" &&
      lock.exists !== true
    ) {
      reasons.push("running-execution-without-lock");
    }

    if (
      TERMINAL_STATUSES.has(execution.status) &&
      lock.exists === true
    ) {
      reasons.push("terminal-execution-with-lock-present");
    }

    return {
      valid: reasons.length === 0,
      reasons,
      executionId: execution.executionId ?? null,
      status: execution.status ?? null,
      verifiedAt: Date.now()
    };
  }
}
