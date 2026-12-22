/*
 * BALABASE WORKER HEARTBEAT ASSESSOR
 * Version: 1.0.0
 *
 * Read-only assessment of worker heartbeat freshness.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryWorkerHeartbeatAssessor {
  constructor(options = {}) {
    const {
      maximumAgeMs = 30000
    } = options;

    if (
      !Number.isFinite(maximumAgeMs) ||
      maximumAgeMs < 1
    ) {
      throw new RangeError("maximumAgeMs must be positive");
    }

    this.maximumAgeMs = maximumAgeMs;
  }

  assess(options = {}) {
    const {
      heartbeat,
      now = Date.now()
    } = options;

    if (
      !heartbeat ||
      typeof heartbeat !== "object" ||
      !Number.isFinite(heartbeat.timestamp)
    ) {
      return {
        healthy: false,
        stale: true,
        reason: "heartbeat-missing-or-invalid",
        assessedAt: now
      };
    }

    if (!Number.isFinite(now)) {
      throw new TypeError("now must be a finite timestamp");
    }

    const ageMs = now - heartbeat.timestamp;

    if (ageMs < 0) {
      return {
        healthy: false,
        stale: true,
        reason: "heartbeat-in-future",
        ageMs,
        assessedAt: now
      };
    }

    const stale = ageMs > this.maximumAgeMs;

    return {
      healthy: !stale,
      stale,
      reason: stale ? "heartbeat-expired" : null,
      executionId: heartbeat.executionId ?? null,
      ageMs,
      maximumAgeMs: this.maximumAgeMs,
      assessedAt: now
    };
  }
}
