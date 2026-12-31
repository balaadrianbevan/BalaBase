/*
 * BALABASE RESTORE SERVER REGISTRATION
 * Version: 1.1.0
 * Owns the restore route boundary, readiness, rate limiting and shutdown.
 * FOR THE GLORY OF YAHUAH
 */

import { RestoreRouteMatcher } from "../restore-runtime-integration/restore-route-matcher.js";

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
    if (this.registered) throw new Error("Restore route is already registered");
    this.registered = true;
    return this;
  }

  unregister() {
    this.registered = false;
  }
}

export function createRestoreServerRegistration(options = {}) {
  const enabled = options.enabled === true;
  const matcher = new RestoreRouteMatcher();
  const runtime = options.runtime;
  const rateLimiter = options.rateLimiter;

  if (enabled && (!runtime || typeof runtime.handle !== "function" ||
      typeof runtime.start !== "function" || typeof runtime.health !== "function" ||
      typeof runtime.close !== "function")) {
    throw new TypeError("An enabled restore registration requires a runtime handler and lifecycle.");
  }
  if (enabled && (!rateLimiter || typeof rateLimiter.middleware !== "function")) {
    throw new TypeError("An enabled restore registration requires rate limiting.");
  }

  let started = false;
  let closed = false;
  const limitedHandler = enabled
    ? rateLimiter.middleware((request, response) => runtime.handle(request, response))
    : null;

  function send(response, status, code, error) {
    if (response.headersSent || response.writableEnded) return;
    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(JSON.stringify({ success: false, code, error }));
  }

  return Object.freeze({
    async start() {
      if (!enabled || closed || started) return;
      await runtime.start();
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
      if (!enabled || closed || !started) {
        send(response, 503, "REMOTE_RESTORE_DISABLED", "Remote restore is unavailable.");
        return true;
      }
      if (request.method !== "POST") {
        send(response, 405, "METHOD_NOT_ALLOWED", "Method not allowed.");
        return true;
      }
      await limitedHandler(request, response);
      return true;
    },

    async health() {
      if (!enabled || closed || !started) return null;
      return runtime.health();
    },

    async close() {
      if (closed) return;
      closed = true;
      if (started) await runtime.close();
    }
  });
}
