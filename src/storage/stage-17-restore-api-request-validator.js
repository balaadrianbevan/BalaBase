/*
 * BALABASE STAGE 17 RESTORE API REQUEST VALIDATOR
 * Version: 1.0.0
 *
 * Validates restore API input without trusting
 * client-supplied identity or authorization fields.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreApiRequestValidator {
  constructor(options = {}) {
    this.maximumPathLength = options.maximumPathLength ?? 4096;
  }

  validate(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new TypeError("Restore request body must be an object.");
    }

    const allowed = new Set([
      "backupPath",
      "destinationPath",
      "expectedSha256",
      "offlineConfirmed"
    ]);

    for (const key of Object.keys(body)) {
      if (!allowed.has(key)) {
        throw new Error(`Unsupported restore request field: ${key}`);
      }
    }

    for (const key of ["backupPath", "destinationPath"]) {
      if (
        typeof body[key] !== "string" ||
        body[key].trim() === "" ||
        body[key].length > this.maximumPathLength
      ) {
        throw new TypeError(`Invalid ${key}.`);
      }
    }

    if (
      body.expectedSha256 !== undefined &&
      (
        typeof body.expectedSha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(body.expectedSha256)
      )
    ) {
      throw new TypeError("Expected SHA-256 must contain 64 hexadecimal characters.");
    }

    if (
      body.offlineConfirmed !== undefined &&
      typeof body.offlineConfirmed !== "boolean"
    ) {
      throw new TypeError("offlineConfirmed must be a boolean.");
    }

    return Object.freeze({
      backupPath: body.backupPath.trim(),
      destinationPath: body.destinationPath.trim(),
      expectedSha256: body.expectedSha256?.toLowerCase(),
      offlineConfirmed: body.offlineConfirmed === true
    });
  }
}
