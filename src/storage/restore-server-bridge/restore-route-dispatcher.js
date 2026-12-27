/*
 * BALABASE RESTORE ROUTE DISPATCHER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreRouteDispatcher {
  constructor(options = {}) {
    if (
      typeof options.handler?.handle !== "function" ||
      typeof options.matcher?.match !== "function" ||
      typeof options.originPolicy?.validate !== "function"
    ) {
      throw new TypeError("Invalid restore dispatcher dependencies");
    }

    this.handler = options.handler;
    this.matcher = options.matcher;
    this.originPolicy = options.originPolicy;
  }

  send(response, status, error) {
    if (response.headersSent || response.writableEnded) {
      return;
    }

    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });

    response.end(JSON.stringify({
      success: false,
      error
    }));
  }

  async handle(request, response) {
    let pathname;

    try {
      pathname = new URL(
        request.url,
        "http://localhost"
      ).pathname;
    } catch {
      return false;
    }

    if (!this.matcher.match(pathname)) {
      return false;
    }

    if (request.method !== "POST") {
      this.send(response, 405, "Method not allowed.");
      return true;
    }

    if (!this.originPolicy.validate(request)) {
      this.send(response, 403, "Request origin rejected.");
      return true;
    }

    return this.handler.handle(request, response);
  }
}
