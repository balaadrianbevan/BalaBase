/*
 * BALABASE RESTORE RECOVERY REPLAY STORE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryReplayStore {
  constructor({ storage } = {}) {
    if (!storage || typeof storage.putIfAbsent !== "function") {
      throw new TypeError("Compatible replay storage is required.");
    }

    this.storage = storage;
  }

  async claim(authorizationId, expiresAt) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required.");
    }

    if (!Number.isSafeInteger(expiresAt)) {
      throw new TypeError("A valid expiresAt timestamp is required.");
    }

    return this.storage.putIfAbsent(authorizationId, expiresAt);
  }
}
