/*
 * BALABASE RESTORE AUTHORIZATION REPLAY STORE
 * Version: 1.3.1
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationReplayStore {
  constructor({ store, clock = Date.now } = {}) {
    if (!store || typeof store.putIfAbsent !== "function") {
      throw new TypeError("Atomic persistent replay storage is required.");
    }
    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }
    this.store = store;
    this.clock = clock;
  }

  async claim(authorizationId, options = {}) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim() ||
      authorizationId.length > 200
    ) {
      throw new TypeError("A valid authorizationId is required.");
    }

    const now = this.clock();
    if (
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(options.expiresAt) ||
      options.expiresAt <= now
    ) {
      throw new Error("Authorization expiration is invalid or expired.");
    }

    for (const field of [
      "principalId", "action", "resourceId", "operatorReference"
    ]) {
      if (typeof options[field] !== "string" || !options[field].trim()) {
        throw new TypeError(`${field} is required.`);
      }
    }

    const isPlatformRestore = options.action === "platform.database.restore";
    if (
      isPlatformRestore
        ? options.projectId !== null
        : (options.projectId !== undefined &&
          (typeof options.projectId !== "string" || !options.projectId.trim()))
    ) {
      throw new TypeError("projectId is invalid for the authorization scope.");
    }

    const record = Object.freeze({
      authorizationId,
      claimedAt: now,
      expiresAt: options.expiresAt,
      principalId: options.principalId.trim(),
      action: options.action.trim(),
      resourceId: options.resourceId.trim(),
      projectId: options.projectId?.trim() ?? null,
      operatorReference: options.operatorReference.trim()
    });

    const inserted = await this.store.putIfAbsent(authorizationId, record);
    if (inserted !== true) {
      throw new Error("Authorization replay detected.");
    }
    return Object.freeze({ ...record, claimed: true });
  }
}