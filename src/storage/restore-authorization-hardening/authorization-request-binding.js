/*
 * BALABASE AUTHORIZATION REQUEST BINDING
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationRequestBinding {
  static assert(decision, request) {
    if (!decision || !request) {
      throw new TypeError("Decision and request are required");
    }

    const fields = [
      "principalId",
      "projectId",
      "resourceId",
      "action",
      "operatorReference"
    ];

    for (const field of fields) {
      if (
        typeof decision[field] !== "string" ||
        decision[field] !== request[field]
      ) {
        throw new Error(`Authorization scope mismatch: ${field}`);
      }
    }

    return true;
  }
}
