/*
 * BALABASE RESTORE ORIGIN POLICY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreOriginPolicy {
  constructor(options = {}) {
    if (
      typeof options.allowedOrigin !== "string" ||
      options.allowedOrigin.trim() === ""
    ) {
      throw new TypeError("A configured allowed origin is required");
    }

    let parsed;

    try {
      parsed = new URL(options.allowedOrigin);
    } catch {
      throw new TypeError("Invalid configured allowed origin");
    }

    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.origin !== options.allowedOrigin
    ) {
      throw new TypeError("Allowed origin must be an exact HTTP origin");
    }

    this.allowedOrigin = parsed.origin;
  }

  validate(request) {
    const origin = request?.headers?.origin;

    if (
      typeof origin !== "string" ||
      origin !== this.allowedOrigin
    ) {
      return false;
    }

    return true;
  }
}
