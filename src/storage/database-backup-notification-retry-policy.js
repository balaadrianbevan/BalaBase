
/*
 * BALABASE BACKUP NOTIFICATION RETRY POLICY
 * Version: 1.0.0
 *
 * Bounded exponential retry scheduling.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseBackupNotificationRetryPolicy {
  constructor(options = {}) {
    this.maxAttempts = options.maxAttempts ?? 5;
    this.baseDelayMs = options.baseDelayMs ?? 1000;
    this.maxDelayMs = options.maxDelayMs ?? 60000;

    if (
      !Number.isSafeInteger(this.maxAttempts) ||
      this.maxAttempts < 1
    ) {
      throw new TypeError("maxAttempts must be a positive integer.");
    }

    if (
      !Number.isSafeInteger(this.baseDelayMs) ||
      this.baseDelayMs < 1
    ) {
      throw new TypeError("baseDelayMs must be a positive integer.");
    }

    if (
      !Number.isSafeInteger(this.maxDelayMs) ||
      this.maxDelayMs < this.baseDelayMs
    ) {
      throw new TypeError(
        "maxDelayMs must be at least baseDelayMs."
      );
    }
  }

  evaluate(options = {}) {
    const attempts = options.attempts;
    const now = options.now ?? Date.now();

    if (
      !Number.isSafeInteger(attempts) ||
      attempts < 0
    ) {
      throw new TypeError(
        "attempts must be a non-negative safe integer."
      );
    }

    if (!Number.isSafeInteger(now) || now < 0) {
      throw new TypeError(
        "now must be a non-negative safe integer."
      );
    }

    const attempt = attempts + 1;

    if (attempt >= this.maxAttempts) {
      return {
        retry: false,
        attempt,
        delayMs: null,
        nextAttemptAt: null
      };
    }

    const exponent = Math.min(attempt - 1, 52);

    const calculatedDelay =
      this.baseDelayMs * (2 ** exponent);

    const delayMs = Math.min(
      calculatedDelay,
      this.maxDelayMs
    );

    if (!Number.isSafeInteger(now + delayMs)) {
      throw new RangeError("Retry timestamp exceeds safe integer range.");
    }

    return {
      retry: true,
      attempt,
      delayMs,
      nextAttemptAt: now + delayMs
    };
  }
}
