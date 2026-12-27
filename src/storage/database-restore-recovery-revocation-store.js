/*
 * BALABASE RESTORE RECOVERY REVOCATION STORE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryRevocationStore {
  constructor({ storage } = {}) {
    if (
      !storage ||
      typeof storage.get !== "function" ||
      typeof storage.put !== "function"
    ) {
      throw new TypeError("Compatible revocation storage is required.");
    }

    this.storage = storage;
  }

  get(authorizationId) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required.");
    }

    return this.storage.get(authorizationId);
  }

  revoke(authorizationId, evidence = {}) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required.");
    }

    return this.storage.put(authorizationId, evidence);
  }
}
