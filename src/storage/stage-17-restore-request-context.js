/*
 * BALABASE STAGE 17 RESTORE REQUEST CONTEXT
 * Version: 1.0.0
 *
 * Separates trusted identity from untrusted
 * restore request data.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreRequestContext {
  constructor(options = {}) {
    if (!options.principalResolver) {
      throw new TypeError("Principal resolver is required.");
    }

    this.principalResolver = options.principalResolver;
    this.clock = options.clock || Date.now;
  }

  async create(request, restoreInput = {}) {
    if (!request || typeof request !== "object") {
      throw new TypeError("Request is required.");
    }

    if (!restoreInput || typeof restoreInput !== "object") {
      throw new TypeError("Restore input is required.");
    }

    const principal = await this.principalResolver.resolve(request);

    const timestamp = this.clock();

    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error("Invalid request context timestamp.");
    }

    return Object.freeze({
      principal,
      requestId:
        typeof request.requestId === "string"
          ? request.requestId
          : null,
      createdAt: timestamp,
      restoreInput: Object.freeze({
        backupPath: restoreInput.backupPath,
        destinationPath: restoreInput.destinationPath,
        expectedSha256: restoreInput.expectedSha256,
        offlineConfirmed: restoreInput.offlineConfirmed === true
      })
    });
  }
}
