
/*
 * BALABASE AUTHORIZATION REPLAY STORE
 * Version: 1.0.0
 *
 * Claims authorization IDs once through a persistent
 * atomic storage adapter.
 *
 * The adapter must provide atomic putIfAbsent semantics.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationReplayStore {
  constructor(options = {}) {
    if (
      !options.store ||
      typeof options.store.putIfAbsent !== "function"
    ) {
      throw new TypeError(
        "Atomic putIfAbsent storage adapter required"
      );
    }

    this.store = options.store;
  }

  async claim(authorizationId, options = {}) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("Authorization ID required");
    }

    if (
      !Number.isSafeInteger(options.expiresAt) ||
      options.expiresAt <= Date.now()
    ) {
      throw new TypeError("Valid future expiration required");
    }

    const record = {
      authorizationId,
      claimedAt: Date.now(),
      expiresAt: options.expiresAt,
      principalId: options.principalId ?? null,
      action: options.action ?? null,
      resourceId: options.resourceId ?? null
    };

    const inserted = await this.store.putIfAbsent(
      authorizationId,
      record
    );

    if (inserted !== true) {
      throw new Error("Authorization replay detected");
    }

    return {
      claimed: true,
      authorizationId,
      claimedAt: record.claimedAt
    };
  }
}
