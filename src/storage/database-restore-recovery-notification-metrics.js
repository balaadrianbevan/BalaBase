
/*
 * BALABASE NOTIFICATION DELIVERY METRICS
 * Version: 1.0.0
 *
 * In-memory operational counters.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const EVENTS = [
  "sent",
  "failed",
  "uncertain",
  "claim-error"
];

export class DatabaseRestoreRecoveryNotificationMetrics {
  constructor(options = {}) {
    const { clock = Date.now } = options;

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    this.clock = clock;
    this.reset();
  }

  reset() {
    this.counters = Object.fromEntries(
      EVENTS.map(event => [event, 0])
    );

    this.startedAt = this.clock();
  }

  record(event) {
    if (!EVENTS.includes(event)) {
      throw new TypeError("Unknown notification metric event");
    }

    this.counters[event] += 1;
  }

  snapshot() {
    const total = Object.values(this.counters).reduce(
      (sum, value) => sum + value,
      0
    );

    return {
      counters: { ...this.counters },
      total,
      startedAt: this.startedAt,
      capturedAt: this.clock()
    };
  }
}
