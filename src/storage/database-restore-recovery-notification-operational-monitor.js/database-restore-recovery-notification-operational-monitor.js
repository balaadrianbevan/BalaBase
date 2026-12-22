
/*
 * BALABASE NOTIFICATION OPERATIONAL MONITOR
 * Version: 1.0.0
 *
 * Tracks provider observations and notification queue
 * capacity. Does not send test notifications or mutate
 * the notification outbox.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationOperationalMonitor {
  constructor(options = {}) {
    const {
      outbox,
      maximumPending = 10_000,
      clock = Date.now
    } = options;

    if (!outbox || typeof outbox.list !== "function") {
      throw new TypeError("A valid outbox is required");
    }

    if (
      !Number.isSafeInteger(maximumPending) ||
      maximumPending < 1
    ) {
      throw new RangeError("maximumPending must be positive");
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    this.outbox = outbox;
    this.maximumPending = maximumPending;
    this.clock = clock;

    this.provider = {
      available: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailure: null
    };
  }

  recordSuccess() {
    this.provider.available = true;
    this.provider.lastSuccessAt = this.clock();
    this.provider.lastFailure = null;
  }

  recordFailure(error) {
    this.provider.available = false;
    this.provider.lastFailureAt = this.clock();

    this.provider.lastFailure = (
      error instanceof Error
        ? error.message
        : String(error ?? "Provider failure")
    ).slice(0, 1000);
  }

  assess() {
    const records = this.outbox.list({
      limit: Number.MAX_SAFE_INTEGER
    });

    if (!Array.isArray(records)) {
      throw new TypeError("Outbox list must return an array");
    }

    const pending = records.filter(
      item => item && item.status === "pending"
    ).length;

    const processing = records.filter(
      item => item && item.status === "processing"
    ).length;

    const capacityAvailable = pending < this.maximumPending;

    const providerKnown = this.provider.available !== null;

    const healthy =
      capacityAvailable &&
      (!providerKnown || this.provider.available === true);

    return {
      healthy,
      provider: { ...this.provider },
      queue: {
        pending,
        processing,
        maximumPending: this.maximumPending,
        capacityAvailable,
        capacityReached: !capacityAvailable
      },
      assessedAt: this.clock()
    };
  }
}
