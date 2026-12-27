/*
 * BALABASE NOTIFICATION BATCH VALIDATOR
 * Version: 1.0.0
 *
 * Validates notification worker batch summaries.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const VALID_RESULTS = new Set([
  "sent",
  "failed",
  "skipped",
  "claim-error",
  "invalid-candidate",
  "invalid-claim",
  "delivery-acknowledgement-uncertain",
  "failure-persistence-error"
]);

export class DatabaseRestoreRecoveryNotificationBatchValidator {
  validate(summary) {
    const reasons = [];

    if (!summary || typeof summary !== "object") {
      return {
        valid: false,
        reasons: ["summary-invalid"]
      };
    }

    if (!Array.isArray(summary.results)) {
      return {
        valid: false,
        reasons: ["results-must-be-an-array"]
      };
    }

    for (const result of summary.results) {
      if (!result || typeof result !== "object") {
        reasons.push("invalid-result-entry");
        continue;
      }

      if (!VALID_RESULTS.has(result.status)) {
        reasons.push("unknown-result-status");
      }
    }

    if (
      !Number.isInteger(summary.examined) ||
      summary.examined !== summary.results.length
    ) {
      reasons.push("examined-count-mismatch");
    }

    if (
      !Number.isFinite(summary.durationMs) ||
      summary.durationMs < 0
    ) {
      reasons.push("invalid-duration");
    }

    const sent = summary.results.filter(
      item => item?.status === "sent"
    ).length;

    const failed = summary.results.filter(
      item => item?.status === "failed"
    ).length;

    const skipped = summary.results.filter(
      item => item?.status === "skipped"
    ).length;

    const uncertain = summary.results.filter(
      item =>
        item?.status === "delivery-acknowledgement-uncertain" ||
        item?.status === "failure-persistence-error"
    ).length;

    if (summary.sent !== sent) {
      reasons.push("sent-count-mismatch");
    }

    if (summary.failed !== failed) {
      reasons.push("failed-count-mismatch");
    }

    if (summary.skipped !== skipped) {
      reasons.push("skipped-count-mismatch");
    }

    if (summary.uncertain !== uncertain) {
      reasons.push("uncertain-count-mismatch");
    }

    return {
      valid: reasons.length === 0,
      reasons: [...new Set(reasons)],
      examined: summary.results.length,
      validatedAt: Date.now()
    };
  }
}
