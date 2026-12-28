/*
 * BALABASE PLATFORM RESTORE SERVER REGISTRATION
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */
const ROUTES = new Set([
  "/api/platform/database/restore",
  "/api/platform/database/backup-sets/latest"
]);

export function createPlatformRestoreServerRegistration(options = {}) {
  const enabled = options.enabled === true;
  if (enabled && typeof options.runtime?.handle !== "function") throw new TypeError("An enabled platform restore registration requires a runtime handler.");
  if (enabled && typeof options.runtime?.health !== "function") throw new TypeError("An enabled platform restore registration requires runtime health.");
  if (enabled && typeof options.runtime?.close !== "function") throw new TypeError("An enabled platform restore registration requires runtime close.");
  if (enabled && typeof options.rateLimiter?.middleware !== "function") throw new TypeError("Platform restore requires rate limiting.");
  let closed = false;
  const protectedHandler = enabled ? options.rateLimiter.middleware((request, response) => options.runtime.handle(request, response)) : null;
  return Object.freeze({
    enabled,
    async handle(request, response) {
      let pathname;
      try { pathname = new URL(request.url, "http://localhost").pathname; } catch { return false; }
      if (!ROUTES.has(pathname)) return false;
      if (!enabled || closed) {
        if (!response.headersSent && !response.writableEnded) {
          response.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          response.end(JSON.stringify({ success: false, error: "Platform restore is not enabled.", code: "PLATFORM_RESTORE_DISABLED" }));
        }
        return true;
      }
      await protectedHandler(request, response);
      return true;
    },
    async health() {
      if (!enabled) return null;
      if (closed) return { healthy: false };
      return options.runtime.health();
    },
    async close() {
      if (closed) return;
      closed = true;
      if (enabled) await options.runtime.close();
    }
  });
}
