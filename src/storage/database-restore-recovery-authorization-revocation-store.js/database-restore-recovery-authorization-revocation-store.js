
/*
 * BALABASE AUTHORIZATION REVOCATION STORE
 * Version: 1.0.0
 *
 * Stores revocation evidence through an injected
 * persistent storage adapter.
 *
 * Copyright (c) 2026 BALABASE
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

    const record = {
      authorizationId,
      revoked: true,
      operatorReference: evidence.operatorReference,
      reason: String(evidence.reason ?? "unspecified"),
      revokedAt: Date.now()
    };

    await this.store.put(authorizationId, record);

    return record;
  }

  async isRevoked(authorizationId) {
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
