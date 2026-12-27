
/*
 * BALABASE AUDIT ANCHOR RETRY MANAGER
 * Bounded Exponential Backoff and Retry Coordination
 * Version: 1.7.0
 * FOR THE GLORY OF YAHUAH
 *
 * This module manages retry schedules only.
 * It does not publish checkpoints or authorize recovery.
 */

export class AuditAnchorRetryManagerError extends Error {
  constructor(message, code = "RETRY_MANAGER_ERROR") {
    super(message);
    this.name = "AuditAnchorRetryManagerError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new AuditAnchorRetryManagerError(message, code);
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`Invalid ${label}.`, "INVALID_INPUT");
  }
  return value.trim();
}

export function calculateRetryDelay(attempt, options = {}) {
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 300000;
  const jitterRatio = options.jitterRatio ?? 0.2;
  const random = options.random ?? Math.random;

  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    fail("Attempt must be a positive integer.", "INVALID_ATTEMPT");
  }

  if (
    !Number.isSafeInteger(baseDelayMs) ||
    baseDelayMs < 1
  ) {
    fail("Invalid base delay.", "INVALID_BASE_DELAY");
  }

  if (
    !Number.isSafeInteger(maxDelayMs) ||
    maxDelayMs < baseDelayMs
  ) {
    fail("Invalid maximum delay.", "INVALID_MAX_DELAY");
  }

  if (
    typeof jitterRatio !== "number" ||
    !Number.isFinite(jitterRatio) ||
    jitterRatio < 0 ||
    jitterRatio > 1
  ) {
    fail("Jitter ratio must be between zero and one.",
      "INVALID_JITTER");
  }

  if (
    typeof random !== "function"
  ) {
    fail("Random source must be a function.", "INVALID_RANDOM");
  }

  const randomValue = random();

  if (
    typeof randomValue !== "number" ||
    !Number.isFinite(randomValue) ||
    randomValue < 0 ||
    randomValue >= 1
  ) {
    fail("Random source must return a value in [0, 1).",
      "INVALID_RANDOM_VALUE");
  }

  const exponent = Math.min(attempt - 1, 30);
  const exponential = Math.min(
    maxDelayMs,
    baseDelayMs * (2 ** exponent)
  );

  const factor =
    1 - jitterRatio + (2 * jitterRatio * randomValue);

  return Math.min(
    maxDelayMs,
    Math.max(1, Math.floor(exponential * factor))
  );
}

export class DatabaseShardMigrationAuditAnchorRetryManager {
  constructor(options = {}) {
    if (
      !options.store ||
      typeof options.store.create !== "function" ||
      typeof options.store.claimDue !== "function" ||
      typeof options.store.recordFailureWithClaim !== "function" ||
      typeof options.store.completeWithClaim !== "function" ||
      typeof options.store.get !== "function"
    ) {
      fail("A compatible retry store is required.",
        "INVALID_STORE");
    }

    this.store = options.store;
    this.clock = options.clock ?? (() => Date.now());

    if (typeof this.clock !== "function") {
      fail("A valid clock function is required.", "INVALID_CLOCK");
    }

    this.workerId = required(
      options.workerId ?? "audit-anchor-retry-manager",
      "worker ID"
    );

    this.policy = Object.freeze({
      maxAttempts: options.maxAttempts ?? 5,
      baseDelayMs: options.baseDelayMs ?? 1000,
      maxDelayMs: options.maxDelayMs ?? 300000,
      jitterRatio: options.jitterRatio ?? 0.2
    });

    if (
      !Number.isSafeInteger(this.policy.maxAttempts) ||
      this.policy.maxAttempts < 1 ||
      this.policy.maxAttempts > 100
    ) {
      fail("Maximum attempts must be between 1 and 100.",
        "INVALID_MAX_ATTEMPTS");
    }

    // Validate policy values at construction time.
    calculateRetryDelay(1, {
      ...this.policy,
      random: () => 0.5
    });

    this.random = options.random ?? Math.random;

    if (typeof this.random !== "function") {
      fail("A valid random function is required.", "INVALID_RANDOM");
    }

    this.leaseMs = options.leaseMs ?? 30000;

    if (
      !Number.isSafeInteger(this.leaseMs) ||
      this.leaseMs < 1000 ||
      this.leaseMs > 3600000
    ) {
      fail("Invalid claim lease.", "INVALID_LEASE");
    }

    this.closed = false;
  }

  ensureOpen() {
    if (this.closed) {
      fail("Retry manager is closed.", "MANAGER_CLOSED");
    }
  }

  now() {
    const value = this.clock();

    if (!Number.isSafeInteger(value) || value < 0) {
      fail("Clock returned an invalid timestamp.", "INVALID_CLOCK");
    }

    return value;
  }

  schedule(requestId, revision) {
    this.ensureOpen();

    return this.store.create({
      requestId: required(requestId, "request ID"),
      revision,
      maxAttempts: this.policy.maxAttempts,
      nextAttemptAt: this.now()
    });
  }

  claimDue(limit = 25) {
    this.ensureOpen();

    return this.store.claimDue(
      this.workerId,
      limit,
      this.leaseMs
    );
  }

  renewClaim(item) {
    this.ensureOpen();

    if (!item || typeof item !== "object") {
      fail("A claimed retry item is required.", "INVALID_ITEM");
    }

    if (typeof this.store.renewClaim !== "function") {
      fail("Retry store does not support lease renewal.",
        "LEASE_RENEWAL_UNAVAILABLE");
    }

    return this.store.renewClaim(
      item.requestId,
      item.revision,
      this.workerId,
      required(item.claimToken, "claim token"),
      this.leaseMs
    );
  }

  recordFailure(item, error) {
    this.ensureOpen();

    if (!item || typeof item !== "object") {
      fail("A claimed retry item is required.", "INVALID_ITEM");
    }

    const current = this.store.get(
      item.requestId,
      item.revision
    );

    if (!current) {
      fail("Retry schedule was not found.", "RETRY_NOT_FOUND");
    }

    const nextAttempt = current.attempts + 1;

    const delay = calculateRetryDelay(nextAttempt, {
      ...this.policy,
      random: this.random
    });

    const now = this.now();
    const nextAttemptAt = now + delay;

    if (!Number.isSafeInteger(nextAttemptAt)) {
      fail("Retry timestamp exceeds the supported range.",
        "INVALID_TIMESTAMP");
    }

    return this.store.recordFailureWithClaim({
      requestId: item.requestId,
      revision: item.revision,
      workerId: this.workerId,
      claimToken: required(item.claimToken, "claim token"),
      nextAttemptAt,
      errorMessage: error?.message ??
        "Unspecified retry failure."
    });
  }

  markCompleted(item) {
    this.ensureOpen();

    if (!item || typeof item !== "object") {
      fail("A claimed retry item is required.", "INVALID_ITEM");
    }

    return this.store.completeWithClaim(
      item.requestId,
      item.revision,
      this.workerId,
      required(item.claimToken, "claim token")
    );
  }

  get(requestId, revision) {
    this.ensureOpen();
    return this.store.get(requestId, revision);
  }

  close() {
    this.closed = true;

    return Object.freeze({
      success: true,
      closed: true
    });
  }
}
