/*
 * BALABASE STAGE 17 RESTORE REQUEST BODY GUARD
 * Version: 1.0.0
 *
 * Validates parsed HTTP request bodies before
 * restore processing.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreRequestBodyGuard {
  constructor(options = {}) {
    if (
      !options.validator ||
      typeof options.validator.validate !== "function"
    ) {
      throw new TypeError("Request validator is required.");
    }

    this.validator = options.validator;
  }

  handle() {
    return (request, response, next) => {
      try {
        if (
          !request.body ||
          typeof request.body !== "object" ||
          Array.isArray(request.body)
        ) {
          return response.status(400).json({
            success: false,
            error: "Invalid restore request body."
          });
        }

        request.stage17ValidatedRestoreInput =
          this.validator.validate(request.body);

        return next();
      } catch {
        return response.status(400).json({
          success: false,
          error: "Restore request validation failed."
        });
      }
    };
  }
}
