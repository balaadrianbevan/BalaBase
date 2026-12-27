/*
 * BALABASE STAGE 17 HTTP RESPONSE WRITER
 * Version: 1.0.0
 *
 * Writes normalized controller responses to
 * an Express-compatible response object.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17HttpResponseWriter {
  write(response, result) {
    if (
      !response ||
      typeof response.status !== "function" ||
      typeof response.json !== "function"
    ) {
      throw new TypeError("Compatible HTTP response is required.");
    }

    if (
      !result ||
      !Number.isInteger(result.status) ||
      result.status < 100 ||
      result.status > 599 ||
      !result.body ||
      typeof result.body !== "object"
    ) {
      throw new TypeError("Invalid HTTP response result.");
    }

    return response
      .status(result.status)
      .json(result.body);
  }
}
