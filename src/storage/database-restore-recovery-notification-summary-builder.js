/*
 * BALABASE NOTIFICATION SUMMARY BUILDER
 * Version: 1.0.0
 *
 * Builds consistent summaries from worker results.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationSummaryBuilder {
  build(options = {}) {
    const {
      executionId,
      startedAt,
      finishedAt = Date.now(),
      results = []
    } = options;

    if (
      typeof executionId !== "string" ||
      !executionId.trim()
    ) {
      throw new TypeError("executionId is required");
    }

    if (
      !Number.isFinite(startedAt) ||
      !Number.isFinite(finishedAt) ||
      finishedAt < startedAt
    ) {
      throw new RangeError("Invalid execution timestamps");
    }

    if (!Array.isArray(results)) {
      throw new TypeError("results must be an array");
    }

    const count = status =>
      results.filter(item => item?.status === status).length;

    return {
      executionId,
      examined: results.length,
      sent: count("sent"),
      failed: count("failed"),
      skipped: count("skipped"),
      uncertain:
        count("delivery-acknowledgement-uncertain") +
        count("failure-persistence-error"),
      durationMs: finishedAt - startedAt,
      results: structuredClone(results)
    };
  }
}
