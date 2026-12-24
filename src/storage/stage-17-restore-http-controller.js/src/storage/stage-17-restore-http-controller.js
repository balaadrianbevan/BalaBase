/*
 * BALABASE STAGE 17 RESTORE HTTP CONTROLLER
 * Version: 1.0.0
 *
 * Connects the restore route handler to
 * an Express-compatible HTTP interface.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  Stage17HttpResponseWriter
} from "./stage-17-http-response-writer.js";

export class Stage17RestoreHttpController {
  constructor(options = {}) {
    if (
      !options.routeHandler ||
      typeof options.routeHandler.handle !== "function"
    ) {
      throw new TypeError("Restore route handler is required.");
    }

    this.routeHandler = options.routeHandler;

    this.responseWriter =
      options.responseWriter ||
      new Stage17HttpResponseWriter();
  }

  handle() {
    return async (request, response, next) => {
      try {
        const result =
          await this.routeHandler.handle(request);

        return this.responseWriter.write(response, result);
      } catch (error) {
        if (typeof next === "function") {
          return next(error);
        }

        return response.status(500).json({
          success: false,
          error: "Restore request failed."
        });
      }
    };
  }
}
