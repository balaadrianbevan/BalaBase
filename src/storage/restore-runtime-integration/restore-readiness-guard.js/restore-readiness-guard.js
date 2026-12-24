/*
 * BALABASE RESTORE READINESS GUARD
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreReadinessGuard {
  constructor(options = {}) {
    if (!options.runtime) {
      throw new TypeError("Restore runtime is required");
    }

    this.runtime = options.runtime;
  }

  isReady() {
    return this.runtime.stateManager.isReady();
  }

  async handle(request, response, next) {
    if (!this.isReady()) {
      if (!response.headersSent && !response.writableEnded) {
        response.writeHead(503, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        });

        response.end(JSON.stringify({
          success: false,
          error: "Restore service is not ready."
        }));
      }

      return false;
    }

    if (typeof next !== "function") {
      throw new TypeError("Next handler is required");
    }

    await next(request, response);
    return true;
  }
}
