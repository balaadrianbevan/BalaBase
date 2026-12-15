
/*
 * BALABASE API RATE LIMITER
 * Module: Request Rate Limiting
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class RateLimitError extends Error {
  constructor(message = "Too many requests.") {
    super(message);
    this.name = "RateLimitError";
    this.code = "RATE_LIMIT_EXCEEDED";
  }
}

export class BalaBaseRateLimiter {
  constructor(options = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.maxRequests = options.maxRequests ?? 10;
    this.maxKeys = options.maxKeys ?? 10_000;
    this.store = new Map();

    if (
      !Number.isSafeInteger(this.windowMs) ||
      this.windowMs <= 0
    ) {
      throw new TypeError("Invalid rate-limit window.");
    }

    if (
      !Number.isSafeInteger(this.maxRequests) ||
      this.maxRequests <= 0
    ) {
      throw new TypeError("Invalid maximum request count.");
    }

    if (
      !Number.isSafeInteger(this.maxKeys) ||
      this.maxKeys <= 0
    ) {
      throw new TypeError("Invalid maximum key count.");
    }
  }

  consume(key, options = {}) {
    if (
      typeof key !== "string" ||
      key.trim().length === 0 ||
      key.length > 512
    ) {
      throw new TypeError("A valid rate-limit key is required.");
    }

    const windowMs = options.windowMs ?? this.windowMs;
    const maxRequests = options.maxRequests ?? this.maxRequests;

    if (
      !Number.isSafeInteger(windowMs) ||
      windowMs <= 0 ||
      !Number.isSafeInteger(maxRequests) ||
      maxRequests <= 0
    ) {
      throw new TypeError("Invalid rate-limit settings.");
    }

    const now = Date.now();

    // Remove expired entries.
    for (const [storedKey, entry] of this.store) {
      if (now >= entry.resetAt) {
        this.store.delete(storedKey);
      }
    }

    let entry = this.store.get(key);

    if (!entry) {
      if (this.store.size >= this.maxKeys) {
        return {
          allowed: false,
          remaining: 0,
          resetAt: now + windowMs,
          retryAfterMs: windowMs
        };
      }

      entry = {
        count: 0,
        resetAt: now + windowMs
      };

      this.store.set(key, entry);
    }

    if (entry.count >= maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: entry.resetAt,
        retryAfterMs: Math.max(0, entry.resetAt - now)
      };
    }

    entry.count++;

    return {
      allowed: true,
      remaining: maxRequests - entry.count,
      resetAt: entry.resetAt,
      retryAfterMs: 0
    };
  }

  reset(key) {
    if (typeof key !== "string") {
      throw new TypeError("A valid key is required.");
    }

    return this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }

  get size() {
    return this.store.size;
  }
}
