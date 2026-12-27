/*
 * BALABASE AUTHORIZATION FAILURE MAPPER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationFailureMapper {
  static map(error) {
    const message = String(error?.message ?? "");

    if (
      message.includes("denied") ||
      message.includes("revoked") ||
      message.includes("replay") ||
      message.includes("Trusted security context")
    ) {
      return Object.freeze({
        statusCode: 403,
        code: "RESTORE_AUTHORIZATION_DENIED",
        message: "Restore authorization denied"
      });
    }

    if (
      message.includes("required") ||
      message.includes("Invalid") ||
      message.includes("scope mismatch")
    ) {
      return Object.freeze({
        statusCode: 400,
        code: "RESTORE_AUTHORIZATION_INVALID",
        message: "Invalid restore authorization request"
      });
    }

    return Object.freeze({
      statusCode: 500,
      code: "RESTORE_AUTHORIZATION_FAILURE",
      message: "Restore authorization could not be completed"
    });
  }
}
