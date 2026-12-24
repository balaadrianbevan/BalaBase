/*
 * BALABASE AUTHORIZATION REVOCATION STORE
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationRevocationStore {
  constructor(options = {}) {
    if (
      !options.store ||
      typeof options.store.get !== "function" ||
      typeof options.store.put !== "function"
    ) {
      throw new TypeError("Persistent revocation store required");
    }

    this.store = options.store;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function");
    }
  }

  async revoke(authorizationId, evidence = {}) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("Authorization ID required");
    }

    if (
      typeof evidence.operatorReference !== "string" ||
      !evidence.operatorReference.trim()
    ) {
      throw new TypeError("Operator reference required");
    }

    const revokedAt = this.clock();

    if (!Number.isSafeInteger(revokedAt)) {
      throw new Error("Invalid revocation clock");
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
      throw new Error("Revocation persistence verification failed");
    }

    return persisted;
  }

  async isRevoked(authorizationId) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("Authorization ID required");
    }

    const record = await this.store.get(authorizationId);

    return Boolean(record && record.revoked === true);
  }

  async assertNotRevoked(authorizationId) {
    if (await this.isRevoked(authorizationId)) {
      throw new Error("Authorization has been revoked");
    }

    return true;
  }
}
