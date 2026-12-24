/*
 * BALABASE AUTHORIZATION REPLAY STORE
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationReplayStore {
  constructor(options = {}) {
    if (
      !options.store ||
      typeof options.store.putIfAbsent !== "function"
    ) {
      throw new TypeError("Atomic persistent store required");
    }

    this.store = options.store;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function");
    }
  }

  async claim(authorizationId, options = {}) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required");
    }

    if (
      !Number.isSafeInteger(options.expiresAt) ||
      options.expiresAt <= 0
    ) {
      throw new TypeError("Valid expiresAt is required");
    }

    const claimedAt = this.clock();

    if (
      !Number.isSafeInteger(claimedAt) ||
      options.expiresAt <= claimedAt
    ) {
      throw new Error("Authorization has expired");
    }

    for (const field of [
      "principalId",
      "action",
      "resourceId",
      "projectId",
      "operatorReference"
    ]) {
      if (
        typeof options[field] !== "string" ||
        !options[field].trim()
      ) {
        throw new TypeError(`${field} is required`);
      }
    }

    const record = Object.freeze({
      authorizationId,
      claimedAt,
      expiresAt: options.expiresAt,
      principalId: options.principalId,
      action: options.action,
      resourceId: options.resourceId,
      projectId: options.projectId,
      operatorReference: options.operatorReference
    });

    const inserted = await this.store.putIfAbsent(
      authorizationId,
      record
    );

    if (inserted !== true) {
      throw new Error("Authorization replay detected");
    }

    return record;
  }
}
