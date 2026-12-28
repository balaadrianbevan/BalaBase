/*
 * BALABASE RESTORE SERVER REGISTRATION
 * Version: 1.0.0
 * Native HTTP server adapter for the isolated remote restore API.
 * FOR THE GLORY OF YAHUAH
 */

import { RestoreRouteMatcher } from "../restore-runtime-integration/restore-route-matcher.js";

function sendUnavailable(response) {
  if (response.headersSent || response.writableEnded) return;
  response.writeHead(503, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify({
    success: false,
    error: "Remote restore is not configured.",
    code: "REMOTE_RESTORE_DISABLED"
  }));
}

export function createRestoreServerRegistration(options = {}) {
  const enabled = options.enabled === true;
  const matcher = options.matcher ?? new RestoreRouteMatcher();

  if (typeof matcher?.match !== "function") {
    throw new TypeError("A restore route matcher is required.");
  }

  if (enabled && typeof options.runtime?.handle !== "function") {
    throw new TypeError("An enabled restore registration requires a runtime handler.");
  }

  if (enabled && typeof options.runtime?.start !== "function") {
    throw new TypeError("An enabled restore registration requires a runtime start method.");
  }

  if (enabled && typeof options.runtime?.health !== "function") {
    throw new TypeError("An enabled restore registration requires a runtime health method.");
  }

  if (enabled && typeof options.runtime?.close !== "function") {
    throw new TypeError("An enabled restore registration requires a runtime close method.");
  }

  let protectedHandler = null;

  if (enabled) {
    if (typeof options.rateLimiter?.middleware !== "function") {
      throw new TypeError("An enabled restore registration requires rate limiting.");
    }

    protectedHandler = options.rateLimiter.middleware(
      (request, response) => options.runtime.handle(request, response)
    );
  }

  let started = false;
  let closed = false;

  return Object.freeze({
    enabled,

    async start() {
      if (!enabled || started) return;
      if (closed) throw new Error("Restore registration is closed.");
      await options.runtime.start();
      started = true;
    },

    async handle(request, response) {
      let pathname;
      try {
        pathname = new URL(request.url, "http://localhost").pathname;
      } catch {
        return false;
      }

      if (!matcher.match(pathname)) return false;

      if (!enabled || !started || closed) {
        sendUnavailable(response);
        return true;
      }

      await protectedHandler(request, response);
      return true;
    },

    async health() {
      if (!enabled) return null;
      if (!started || closed) {
        return Object.freeze({ healthy: false, checks: [] });
      }
      return options.runtime.health();
    },

    async close() {
      if (closed) return;
      closed = true;
      if (enabled && started) await options.runtime.close();
      started = false;
    }
  });
}

/*
 * Backward-compatible manual registration adapter.
 * Existing lifecycle callers can continue using register/unregister.
 */
export class RestoreServerRegistration {
  constructor(options = {}) {
    if (typeof options.handle !== "function") {
      throw new TypeError("Restore request handler is required");
    }
    this.handleRestore = options.handle;
    this.registered = false;
  }

  async handle(request, response) {
    if (!this.registered) return false;
    return this.handleRestore(request, response);
  }

  register() {
    if (this.registered) {
      throw new Error("Restore route is already registered");
    }
    this.registered = true;
    return this;
  }

  unregister() {
    this.registered = false;
  }
}
