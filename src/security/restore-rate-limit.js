/*
 * BALABASE RESTORE API RATE LIMITING
 * Version: 1.0.0
 * Uses the socket peer address; forwarded client headers are ignored.
 * FOR THE GLORY OF YAHUAH
 */

import { BalaBaseRateLimiter } from "./rate-limiter.js";

export class BalaBaseRestoreRateLimit {
  constructor(options = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.maxRequests = options.maxRequests ?? 3;
    this.limiter = options.limiter ?? new BalaBaseRateLimiter({
      windowMs: this.windowMs,
      maxRequests: this.maxRequests,
      maxKeys: options.maxKeys ?? 10_000
    });

    if (
      !Number.isSafeInteger(this.windowMs) ||
      this.windowMs < 1 ||
      !Number.isSafeInteger(this.maxRequests) ||
      this.maxRequests < 1 ||
      typeof this.limiter?.consume !== "function"
    ) {
      throw new TypeError("Invalid restore rate-limit configuration.");
    }
  }

  getRoute(request) {
    if (!request || typeof request.url !== "string") {
      return null;
    }

    let pathname;
    try {
      pathname = new URL(request.url, "http://localhost").pathname;
    } catch {
      return null;
    }

    if (
      request.method === "GET" &&
      pathname === "/api/platform/database/backup-sets/latest"
    ) {
      return "platform-backup-set-read";
    }

    if (request.method !== "POST") return null;

    if (pathname === "/api/platform/database/restore") {
      return "platform";
    }

    const match = pathname.match(
      /^\/api\/database\/projects\/([^/]+)\/restore$/
    );

    if (!match) return null;

    let projectId;
    try {
      projectId = decodeURIComponent(match[1]);
    } catch {
      return null;
    }

    if (
      !projectId ||
      projectId.length > 128 ||
      /[\u0000-\u001f\u007f]/.test(projectId)
    ) {
      return null;
    }

    return projectId;
  }

  check(request) {
    const projectId = this.getRoute(request);
    if (!projectId) return { limited: false, operation: null };

    const address = request.socket?.remoteAddress;
    if (typeof address !== "string" || !address.trim()) {
      return {
        limited: true,
        status: 503,
        message: "Restore request protection is unavailable."
      };
    }

    const key = "restore:" + projectId + ":" + address;
    const result = this.limiter.consume(key, {
      windowMs: this.windowMs,
      maxRequests: this.maxRequests
    });

    if (!result.allowed) {
      return {
        limited: true,
        status: 429,
        message: "Too many restore requests. Please try again later.",
        retryAfterMs: result.retryAfterMs
      };
    }

    return {
      limited: false,
      operation: "restore",
      remaining: result.remaining,
      resetAt: result.resetAt
    };
  }

  middleware(handler) {
    if (typeof handler !== "function") {
      throw new TypeError("A restore request handler is required.");
    }

    return async (request, response) => {
      let result;
      try {
        result = this.check(request);
      } catch {
        result = {
          limited: true,
          status: 503,
          message: "Restore request protection is unavailable."
        };
      }

      if (result.limited) {
        response.writeHead(result.status, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          ...(result.status === 429
            ? {
                "Retry-After": String(
                  Math.max(1, Math.ceil(result.retryAfterMs / 1000))
                )
              }
            : {})
        });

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
