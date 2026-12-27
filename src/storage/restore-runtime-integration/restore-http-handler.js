/*
 * BALABASE RESTORE HTTP HANDLER
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreHttpHandler {
  constructor(options = {}) {
    for (const name of [
      "runtime",
      "bodyReader",
      "requestValidator",
      "routeMatcher",
      "contextResolver"
    ]) {
      if (!options[name]) {
        throw new TypeError(`${name} is required`);
      }
    }

    this.runtime = options.runtime;
    this.bodyReader = options.bodyReader;
    this.requestValidator = options.requestValidator;
    this.routeMatcher = options.routeMatcher;
    this.contextResolver = options.contextResolver;
  }

  send(response, status, body) {
    if (response.headersSent || response.writableEnded) {
      return;
    }

    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });

    response.end(JSON.stringify(body));
  }

  async handle(request, response) {
    let pathname;

    try {
      pathname = new URL(request.url, "http://localhost").pathname;
    } catch {
      this.send(response, 400, {
        success: false,
        error: "Invalid request URL."
      });
      return true;
    }

    const route = this.routeMatcher.match(pathname);

    if (!route) {
      return false;
    }

    if (request.method !== "POST") {
      this.send(response, 405, {
        success: false,
        error: "Method not allowed."
      });
      return true;
    }

    try {
      const contentType = String(
        request.headers["content-type"] ?? ""
      ).toLowerCase();

      if (!contentType.startsWith("application/json")) {
        this.send(response, 415, {
          success: false,
          error: "Content-Type must be application/json."
        });
        return true;
      }

      const body = await this.bodyReader.read(request);
      const restoreRequest = this.requestValidator.validate(body);

      // The resolver receives only validated restore metadata. It must
      // derive identity from the authenticated session, never request fields.
      const trustedContext = await this.contextResolver.resolve(
        request,
        route.projectId,
        restoreRequest
      );

      const result = await this.runtime.restore(
        trustedContext,
        restoreRequest
      );

      this.send(response, 200, {
        success: true,
        result
      });
    } catch (error) {
      const status = Number.isInteger(error.statusCode)
        ? error.statusCode
        : 403;

      this.send(response, status, {
        success: false,
        error:
          status >= 500
            ? "Restore operation is unavailable."
            : status === 403
              ? "Restore authorization failed."
              : error.message
      });
    }

    return true;
  }
}
