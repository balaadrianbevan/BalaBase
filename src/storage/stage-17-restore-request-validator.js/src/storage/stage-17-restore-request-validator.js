/*
 * BALABASE RESTORE REQUEST VALIDATOR
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreRequestValidator {
  validate(request = {}) {
    if (!request || typeof request !== "object") {
      throw new TypeError("Restore request is required");
    }

    if (request.explicitlyRequested !== true) {
      throw new Error("Explicit restore confirmation is required");
    }

    if (
      typeof request.destinationPath !== "string" ||
      !request.destinationPath.trim()
    ) {
      throw new TypeError("Destination path is required");
    }

    if (
      typeof request.backupPath !== "string" ||
      !request.backupPath.trim()
    ) {
      throw new TypeError("Backup path is required");
    }

    if (
      typeof request.operatorReference !== "string" ||
      !request.operatorReference.trim()
    ) {
      throw new TypeError("Operator reference is required");
    }

    if (
      typeof request.projectId !== "string" ||
      !request.projectId.trim()
    ) {
      throw new TypeError("Project ID is required");
    }

    return Object.freeze({
      explicitlyRequested: true,
      destinationPath: request.destinationPath.trim(),
      backupPath: request.backupPath.trim(),
      operatorReference: request.operatorReference.trim(),
      projectId: request.projectId.trim(),
      expectedSHA256: request.expectedSHA256 ?? null,
      overwrite: request.overwrite === true
    });
  }
}
