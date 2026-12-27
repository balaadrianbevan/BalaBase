/*
 * BALABASE STAGE 17 RESTORE API ERROR MAPPER
 * Version: 1.0.0
 *
 * Converts internal errors into safe API responses.
 * Internal paths and exception details are not exposed.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreApiErrorMapper {
  map(error) {
    const code =
      typeof error?.code === "string"
        ? error.code
        : null;

    const known = {
      RESTORE_PERMISSION_DENIED: {
        status: 403,
        message: "Restore permission denied."
      },
      RESTORE_REQUEST_INVALID: {
        status: 400,
        message: "Restore request is invalid."
      },
      RESTORE_CONFLICT: {
        status: 409,
        message: "Restore operation conflicts with another operation."
      },
      RESTORE_UNAVAILABLE: {
        status: 503,
        message: "Restore service is temporarily unavailable."
      }
    };

    const result = known[code] || {
      status: 500,
      message: "Restore operation could not be completed."
    };

    return Object.freeze({
      status: result.status,
      body: Object.freeze({
        success: false,
        error: result.message,
        code: code && known[code] ? code : "RESTORE_FAILED"
      })
    });
  }
}
