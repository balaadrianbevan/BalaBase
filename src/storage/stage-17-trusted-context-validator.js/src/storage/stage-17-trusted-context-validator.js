/*
 * BALABASE TRUSTED CONTEXT VALIDATOR
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17TrustedContextValidator {
  validate(context) {
    if (!context || typeof context !== "object") {
      throw new TypeError("Trusted context is required");
    }

    if (context.trusted !== true) {
      throw new Error("Untrusted security context");
    }

    if (
      typeof context.userId !== "string" ||
      !context.userId.trim()
    ) {
      throw new Error("Trusted user identity is required");
    }

    if (
      typeof context.projectId !== "string" ||
      !context.projectId.trim()
    ) {
      throw new Error("Trusted project identity is required");
    }

    return Object.freeze({
      trusted: true,
      userId: context.userId.trim(),
      projectId: context.projectId.trim()
    });
  }
}
