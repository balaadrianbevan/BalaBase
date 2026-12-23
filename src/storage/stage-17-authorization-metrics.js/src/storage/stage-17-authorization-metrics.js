/*
 * BALABASE AUTHORIZATION METRICS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 *
 * In-memory operational counters.
 * Do not use as a durable audit source.
 */

const METRICS = [
  "requested",
  "approved",
  "denied",
  "consumed",
  "revoked",
  "failed",
  "replayRejected"
];

export class Stage17AuthorizationMetrics {
  constructor() {
    this.counters = Object.fromEntries(
      METRICS.map(name => [name, 0])
    );
  }

  increment(name, amount = 1) {
    if (!METRICS.includes(name)) {
      throw new Error("Unknown authorization metric");
    }

    if (
      !Number.isSafeInteger(amount) ||
      amount <= 0
    ) {
      throw new TypeError("Metric increment must be positive");
    }

    const next = this.counters[name] + amount;

    if (!Number.isSafeInteger(next)) {
      throw new Error("Metric counter overflow");
    }

    this.counters[name] = next;
    return next;
  }

  snapshot() {
    return Object.freeze({
      ...this.counters
    });
  }

  reset() {
    for (const name of METRICS) {
      this.counters[name] = 0;
    }
  }
}
