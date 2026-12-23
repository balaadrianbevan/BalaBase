/*
 * BALABASE RESTORE RESULT VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreResultValidator {
  validate(result) {
    if (!result || typeof result !== "object") {
      throw new TypeError("Restore result is required");
    }

    if (result.success !== true) {
      throw new Error("Restore did not report success");
    }

    if (
      typeof result.restoredPath !== "string" ||
      !result.restoredPath.trim()
    ) {
      throw new Error("Restored path is missing");
    }

    if (
      typeof result.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(result.sha256)
    ) {
      throw new Error("Restore SHA-256 is invalid");
    }

    if (
      !Number.isSafeInteger(result.size) ||
      result.size < 0
    ) {
      throw new Error("Restore size is invalid");
    }

    if (
      result.integrityCheck !== true &&
      result.integrityCheck !== "ok"
    ) {
      throw new Error("Restore integrity was not confirmed");
    }

    return Object.freeze({
      success: true,
      restoredPath: result.restoredPath,
      sha256: result.sha256.toLowerCase(),
      size: result.size,
      integrityCheck: result.integrityCheck,
      directorySynced: result.directorySynced === true,
      restoredAt: result.restoredAt ?? null
    });
  }
}
