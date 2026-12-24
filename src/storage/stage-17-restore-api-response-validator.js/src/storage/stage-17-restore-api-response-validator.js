/*
 * BALABASE STAGE 17 RESTORE API RESPONSE VALIDATOR
 * Version: 1.0.0
 *
 * Validates controller output before it reaches
 * the HTTP response writer.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreApiResponseValidator {
  validate(result) {
    if (!result || typeof result !== "object") {
      throw new TypeError("Response result is required.");
    }

    if (
      !Number.isInteger(result.status) ||
      result.status < 100 ||
      result.status > 599
    ) {
      throw new TypeError("Invalid HTTP status.");
    }

    if (
      !result.body ||
      typeof result.body !== "object" ||
      Array.isArray(result.body)
    ) {
      throw new TypeError("Response body must be an object.");
    }

    return Object.freeze({
      status: result.status,
      body: Object.freeze({ ...result.body })
    });
  }
}
