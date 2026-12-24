/*
 * BALABASE STAGE 17 RESTORE CORRELATION MIDDLEWARE
 * Version: 1.0.0
 *
 * Attaches server-generated correlation information
 * to restore requests.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreCorrelationMiddleware {
  constructor(options = {}) {
    if (
      !options.correlation ||
      typeof options.correlation.attach !== "function"
    ) {
      throw new TypeError("Correlation provider is required.");
    }

    this.correlation = options.correlation;
  }

  handle() {
    return (request, response, next) => {
      try {
        const result = this.correlation.attach(request);

        if (typeof response.setHeader === "function") {
          response.setHeader("X-Request-ID", result.requestId);
        }

        return next();
      } catch {
        return response.status(500).json({
          success: false,
          error: "Request correlation could not be established."
        });
      }
    };
  }
}
