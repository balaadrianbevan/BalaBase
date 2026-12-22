
/*
 * BALABASE NOTIFICATION PROCESSING TIMEOUT ASSESSMENT
 * Version: 1.0.0
 *
 * Read-only identification of potentially abandoned
 * notification processing records.
 *
 * Never retries or changes notification records.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationTimeoutAssessment {
  constructor(options = {}) {
    const {
      outbox,
      timeoutMs = 5 * 60 * 1000,
      clock = Date.now
    } = options;

    if (!outbox || typeof outbox.list !== "function") {
      throw new TypeError("A valid outbox is required");
    }

    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
      throw new RangeError("timeoutMs must be positive");
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    this.outbox = outbox;
    this.timeoutMs = timeoutMs;
    this.clock = clock;
  }

  assess() {
    const records = this.outbox.list({
      status: "processing",
      limit: Number.MAX_SAFE_INTEGER
    });

    if (!Array.isArray(records)) {
      throw new TypeError("Outbox list must return an array");
    }

    const now = this.clock();

    const assessments = records.map(record => {
      const timestamp = record.updatedAt ?? record.claimedAt;

      if (!Number.isFinite(timestamp)) {
        return {
          notificationId: record.id ?? null,
          status: "invalid-timestamp",
          eligibleForReview: false
        };
      }

      const ageMs = Math.max(0, now - timestamp);

      return {
        notificationId: record.id,
        ageMs,
        status: ageMs >= this.timeoutMs
          ? "potentially-abandoned"
          : "within-timeout",
        eligibleForReview: ageMs >= this.timeoutMs
      };
    });

    return {
      total: assessments.length,
      potentiallyAbandoned: assessments.filter(
        item => item.eligibleForReview
      ).length,
      assessments,
      assessedAt: now,
      readOnly: true
    };
  }
}
