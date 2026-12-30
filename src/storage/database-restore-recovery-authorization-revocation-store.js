/*
 * BALABASE RESTORE AUTHORIZATION REVOCATION STORE
 * Version: 1.3.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationRevocationStore {
  constructor({
    store,
    clock = Date.now
  } = {}) {
    if (
      !store ||
      typeof store.get !== "function" ||
      typeof store.put !== "function"
    ) {
      throw new TypeError("Persistent revocation storage is required.");
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    this.store = store;
    this.clock = clock;
  }

  async revoke(authorizationId, evidence = {}) {
    this.#validateId(authorizationId);

    if (
      !evidence ||
      typeof evidence.operatorReference !== "string" ||
      !evidence.operatorReference.trim()
    ) {
      throw new TypeError("Operator reference (operatorReference) is required.");
    }

    const revokedAt = this.clock();

    if (!Number.isSafeInteger(revokedAt) || revokedAt < 0) {
      throw new Error("Invalid revocation timestamp.");
    }

    const record = Object.freeze({
      authorizationId,
      revoked: true,
      operatorReference: evidence.operatorReference.trim(),
      reason: String(evidence.reason ?? "unspecified").slice(0, 500),
      revokedAt
    });

    await this.store.put(authorizationId, record);

    const persisted = await this.store.get(authorizationId);

    if (
      !persisted ||
      persisted.authorizationId !== authorizationId ||
      persisted.revoked !== true ||
      persisted.revokedAt !== revokedAt
    ) {
      throw new Error("Revocation persistence verification failed.");
    }

    return persisted;
  }

  async isRevoked(authorizationId) {
    this.#validateId(authorizationId);

    const record = await this.store.get(authorizationId);

    return Boolean(record && record.revoked === true);
  }

  async assertNotRevoked(authorizationId) {
    if (await this.isRevoked(authorizationId)) {
      throw new Error("Authorization has been revoked.");
    }

    return true;
  }

  #validateId(authorizationId) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim() ||
      authorizationId.length > 200
    ) {
      throw new TypeError("A valid authorizationId is required.");
    }
  }
}