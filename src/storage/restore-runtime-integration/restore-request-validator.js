/*
 * BALABASE RESTORE REQUEST VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

const ALLOWED_FIELDS = new Set([
  "backupPath",
  "destinationPath",
  "expectedSha256",
  "offlineConfirmed"
]);

export class RestoreRequestValidator {
  validate(input = {}) {
    if (
      input === null ||
      typeof input !== "object" ||
      Array.isArray(input)
    ) {
      throw new TypeError("Invalid restore request");
    }

    for (const key of Object.keys(input)) {
      if (!ALLOWED_FIELDS.has(key)) {
        throw new Error(
          `Unsupported restore request field: ${key}`
        );
      }
    }

    for (const field of ["backupPath", "destinationPath"]) {
      if (
        typeof input[field] !== "string" ||
        input[field].trim() === ""
      ) {
        throw new TypeError(`${field} is required`);
      }
    }

    if (
      input.expectedSha256 !== undefined &&
      (
        typeof input.expectedSha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(input.expectedSha256)
      )
    ) {
      throw new TypeError("Invalid expected SHA-256 value");
    }

    if (
      input.offlineConfirmed !== undefined &&
      typeof input.offlineConfirmed !== "boolean"
    ) {
      throw new TypeError("offlineConfirmed must be boolean");
    }

    return Object.freeze({
      backupPath: input.backupPath,
      destinationPath: input.destinationPath,
      ...(input.expectedSha256
        ? { expectedSha256: input.expectedSha256 }
        : {}),
      ...(input.offlineConfirmed !== undefined
        ? { offlineConfirmed: input.offlineConfirmed }
        : {})
    });
  }
}
