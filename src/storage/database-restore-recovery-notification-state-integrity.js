/*
 * BALABASE NOTIFICATION STATE INTEGRITY
 * Version: 1.0.0
 *
 * Checks notification state invariants without mutation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const VALID_STATUSES = new Set([
  "pending",
  "processing",
  "sent",
  "failed"
]);

export class DatabaseRestoreRecoveryNotificationStateIntegrity {
  verify(options = {}) {
    const { state } = options;

    if (
      !state ||
      typeof state !== "object" ||
      !Array.isArray(state.notifications)
    ) {
      return {
        valid: false,
        reasons: ["invalid-outbox-state"]
      };
    }

    const reasons = [];
    const ids = new Set();
    const dedupeKeys = new Set();

    for (const record of state.notifications) {
      if (!record || typeof record !== "object") {
        reasons.push("invalid-notification-record");
        continue;
      }

      if (
        typeof record.id !== "string" ||
        !record.id.trim()
      ) {
        reasons.push("missing-notification-id");
      } else if (ids.has(record.id)) {
        reasons.push("duplicate-notification-id");
      } else {
        ids.add(record.id);
      }

      if (
        typeof record.dedupeKey !== "string" ||
        !record.dedupeKey.trim()
      ) {
        reasons.push("missing-deduplication-key");
      } else if (dedupeKeys.has(record.dedupeKey)) {
        reasons.push("duplicate-deduplication-key");
      } else {
        dedupeKeys.add(record.dedupeKey);
      }

      if (!VALID_STATUSES.has(record.status)) {
        reasons.push("invalid-notification-status");
      }

      if (
        !Number.isInteger(record.attempts) ||
        record.attempts < 0
      ) {
        reasons.push("invalid-attempt-count");
      }

      if (
        !Number.isFinite(record.createdAt) ||
        !Number.isFinite(record.updatedAt) ||
        record.updatedAt < record.createdAt
      ) {
        reasons.push("invalid-notification-timestamps");
      }

      if (
        record.status === "sent" &&
        !Number.isFinite(record.sentAt)
      ) {
        reasons.push("sent-notification-missing-sent-time");
      }

      if (
        record.status === "processing" &&
        record.attempts < 1
      ) {
        reasons.push("processing-notification-has-no-attempt");
      }
    }

    return {
      valid: reasons.length === 0,
      reasons: [...new Set(reasons)],
      records: state.notifications.length,
      verifiedAt: Date.now()
    };
  }
}
