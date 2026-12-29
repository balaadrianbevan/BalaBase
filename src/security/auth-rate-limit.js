
/*
 * BALABASE AUTHENTICATION RATE LIMITING
 * Module: Authentication Request Protection
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  BalaBaseRateLimiter
} from "./rate-limiter.js";
import { createTrustedProxyBlockList, resolveClientAddress } from "./trusted-proxy.js";

export const AUTH_RATE_LIMITS = Object.freeze({
  login: Object.freeze({
    path: "/api/auth/login",
    method: "POST",
    windowMs: 60_000,
    maxRequests: 5
  }),

  registration: Object.freeze({
    path: "/api/auth/register",
    method: "POST",
    windowMs: 60_000,
    maxRequests: 3
  }),
  passwordResetRequest: Object.freeze({ path: "/api/auth/password-reset/request", method: "POST", windowMs: 60_000, maxRequests: 3 }),
  passwordResetConfirm: Object.freeze({ path: "/api/auth/password-reset/confirm", method: "POST", windowMs: 60_000, maxRequests: 5 }),
  passwordChange: Object.freeze({ path: "/api/auth/password/change", method: "POST", windowMs: 60_000, maxRequests: 5 }),
  verificationRequest: Object.freeze({ path: "/api/auth/verification/request", method: "POST", windowMs: 60_000, maxRequests: 3 }),
  verificationConfirm: Object.freeze({ path: "/api/auth/verification/confirm", method: "POST", windowMs: 60_000, maxRequests: 5 }),
  mfaEnrollment: Object.freeze({ path: "/api/auth/mfa/enrollment", method: "POST", windowMs: 60_000, maxRequests: 3 }),
  mfaConfirm: Object.freeze({ path: "/api/auth/mfa/confirm", method: "POST", windowMs: 60_000, maxRequests: 5 }),
  mfaDisable: Object.freeze({ path: "/api/auth/mfa/disable", method: "POST", windowMs: 60_000, maxRequests: 5 }),
  refresh: Object.freeze({ path: "/api/auth/refresh", method: "POST", windowMs: 60_000, maxRequests: 30 }),
  logout: Object.freeze({ path: "/api/auth/logout", method: "POST", windowMs: 60_000, maxRequests: 10 }),
  sessionList: Object.freeze({ path: "/api/auth/sessions", method: "GET", windowMs: 60_000, maxRequests: 60 })
});

export class BalaBaseAuthRateLimit {
  constructor(options = {}) {
    this.limiter =
      options.limiter || new BalaBaseRateLimiter({
        windowMs: 60_000,
        maxRequests: 5,
        maxKeys: 10_000
      });

    if (
      typeof this.limiter.consume !== "function"
    ) {
      throw new TypeError(
        "A valid rate limiter is required."
      );
    }

    this.policies = options.policies || AUTH_RATE_LIMITS;
    this.trustedProxies = createTrustedProxyBlockList(options.trustedProxyCidrs || []);
  }

  getPolicy(path, method) {
    const pathname = typeof path === "string" ? path.split("?")[0] : path;
    for (const policy of Object.values(this.policies)) {
      if (policy.path === pathname && policy.method === method) return policy;
    }

    if (typeof pathname === "string" && pathname.startsWith("/api/auth/")) {
      const rateLimitPath = pathname.startsWith("/api/auth/sessions/")
        ? "/api/auth/sessions/:id"
        : pathname;
      return Object.freeze({
        path: rateLimitPath,
        method,
        windowMs: 60_000,
        maxRequests: 30
      });
    }

    return null;
  }

  getClientKey(request, path) {
    const address = resolveClientAddress(request, this.trustedProxies);
    if (!address) return null;
    return `${path}:${address}`;
  }

  check(request) {
    const policy = this.getPolicy(
      request.url,
      request.method
    );

    if (!policy) {
      return {
        limited: false,
        policy: null
      };
    }

    const key = this.getClientKey(
      request,
      policy.path
    );

    if (!key) {
      return {
        limited: true,
        status: 503,
        message: "Request protection is unavailable."
      };
    }

    let result;
    try {
      result = this.limiter.consume(key, {
        windowMs: policy.windowMs,
        maxRequests: policy.maxRequests
      });
    } catch {
      return {
        limited: true,
        status: 503,
        message: "Request protection is temporarily unavailable."
      };
    }

    if (!result.allowed) {
      return {
        limited: true,
        status: 429,
        message: "Too many requests. Please try again later.",
        retryAfterMs: result.retryAfterMs,
        resetAt: result.resetAt
      };
    }

    return {
      limited: false,
      policy,
      remaining: result.remaining,
      resetAt: result.resetAt
    };
  }

  async checkAsync(request) {
    const policy = this.getPolicy(request.url, request.method);
    if (!policy) return { limited: false, policy: null };
    const key = this.getClientKey(request, policy.path);
    if (!key) return { limited: true, status: 503, message: "Request protection is unavailable." };
    const result = await this.limiter.consume(key, {
      windowMs: policy.windowMs,
      maxRequests: policy.maxRequests
    });
    if (!result?.allowed) {
      return {
        limited: true,
        status: result ? 429 : 503,
        message: result ? "Too many requests. Please try again later." : "Request protection is unavailable.",
        retryAfterMs: result?.retryAfterMs ?? 0,
        resetAt: result?.resetAt
      };
    }
    return { limited: false, policy, remaining: result.remaining, resetAt: result.resetAt };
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
        result = await this.checkAsync(request);
      } catch {
        result = { limited: true, status: 503, message: "Request protection is temporarily unavailable." };
      }

      if (result.limited) {
        response.writeHead(result.status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...(result.status === 429
            ? {
                "Retry-After": String(
                  Math.max(
                    1,
                    Math.ceil(result.retryAfterMs / 1000)
                  )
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
