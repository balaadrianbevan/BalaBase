
/*
 * BALABASE FILE STORAGE RATE LIMITING
 * Module: File Storage Request Protection
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  BalaBaseRateLimiter
} from "./rate-limiter.js";

export const FILE_STORAGE_RATE_LIMITS = Object.freeze({
  upload: Object.freeze({
    method: "POST",
    windowMs: 60_000,
    maxRequests: 10
  }),

  list: Object.freeze({
    method: "GET",
    windowMs: 60_000,
    maxRequests: 120,
    fileRequired: false
  }),

  download: Object.freeze({
    method: "GET",
    windowMs: 60_000,
    maxRequests: 120,
    fileRequired: true
  }),

  delete: Object.freeze({
    method: "DELETE",
    windowMs: 60_000,
    maxRequests: 20,
    fileRequired: true
  })
});

export class BalaBaseFileStorageRateLimit {
  constructor(options = {}) {
    this.limiter =
      options.limiter ||
      new BalaBaseRateLimiter({
        windowMs: 60_000,
        maxRequests: 120,
        maxKeys: 10_000
      });

    if (
      !this.limiter ||
      typeof this.limiter.consume !== "function"
    ) {
      throw new TypeError(
        "A valid rate limiter is required."
      );
    }

    this.policies =
      options.policies || FILE_STORAGE_RATE_LIMITS;
  }

  getOperation(request) {
    if (
      !request ||
      typeof request.method !== "string" ||
      typeof request.url !== "string"
    ) {
      return null;
    }

    let pathname;

    try {
      pathname = new URL(
        request.url,
        "http://localhost"
      ).pathname;
    } catch {
      return null;
    }

    const match = pathname.match(
      /^\/api\/storage\/projects\/[^/]+\/files(?:\/[^/]+)?$/
    );

    if (!match) {
      return null;
    }

    const fileRequired =
      /\/files\/[^/]+$/.test(pathname);

    if (request.method === "POST" && !fileRequired) {
      return "upload";
    }

    if (request.method === "GET") {
      return fileRequired ? "download" : "list";
    }

    if (request.method === "DELETE" && fileRequired) {
      return "delete";
    }

    return null;
  }

  getClientKey(request, operation) {
    const address = request.socket?.remoteAddress;

    if (
      typeof address !== "string" ||
      !address.trim()
    ) {
      return null;
    }

    // Never trust client-supplied forwarded IP headers.
    return `file-storage:${operation}:${address}`;
  }

  check(request) {
    const operation = this.getOperation(request);

    if (!operation) {
      return {
        limited: false,
        operation: null
      };
    }

    const policy = this.policies[operation];

    if (!policy) {
      return {
        limited: true,
        status: 503,
        message: "File storage protection is unavailable."
      };
    }

    const key = this.getClientKey(
      request,
      operation
    );

    if (!key) {
      return {
        limited: true,
        status: 503,
        message: "Request protection is unavailable."
      };
    }

    const result = this.limiter.consume(key, {
      windowMs: policy.windowMs,
      maxRequests: policy.maxRequests
    });

    if (!result.allowed) {
      return {
        limited: true,
        status: 429,
        operation,
        message: "Too many file storage requests. Please try again later.",
        retryAfterMs: result.retryAfterMs,
        resetAt: result.resetAt
      };
    }

    return {
      limited: false,
      operation,
      remaining: result.remaining,
      resetAt: result.resetAt
    };
  }

  middleware(handler) {
    if (typeof handler !== "function") {
      throw new TypeError(
        "A request handler is required."
      );
    }

    return async (request, response) => {
      let result;

      try {
        result = this.check(request);
      } catch {
        response.writeHead(503, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        });

        response.end(JSON.stringify({
          success: false,
          error: "Request protection is unavailable.",
          code: "RATE_LIMIT_UNAVAILABLE"
        }));

        return;
      }

      if (result.limited) {
        const headers = {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        };

        if (result.status === 429) {
          headers["Retry-After"] = String(
            Math.max(
              1,
              Math.ceil(result.retryAfterMs / 1000)
            )
          );
        }

        response.writeHead(result.status, headers);

        response.end(JSON.stringify({
          success: false,
          error: result.message,
          code: result.status === 429
            ? "RATE_LIMIT_EXCEEDED"
            : "RATE_LIMIT_UNAVAILABLE"
        }));

        return;
      }

      return handler(request, response);
    };
  }
}
