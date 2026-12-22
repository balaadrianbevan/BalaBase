
/*
 * BALABASE AUTHORIZATION REPLAY STORE
 * Version: 1.1.0
 *
 * Prevents reuse of authorization decisions.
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
      throw new TypeError("store.putIfAbsent is required");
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

    if (!Number.isSafeInteger(options.expiresAt)) {
      throw new TypeError("expiresAt must be a safe integer");
    }

    const claimedAt = this.clock();

    if (
      !Number.isSafeInteger(claimedAt) ||
      options.expiresAt <= claimedAt
    ) {
      throw new Error("Authorization has expired");
    }

    const record = Object.freeze({
      authorizationId,
      claimedAt,
      expiresAt: options.expiresAt,
      principalId: options.principalId ?? null,
      action: options.action ?? null,
      resourceId: options.resourceId ?? null,
      projectId: options.projectId ?? null,
      operatorReference: options.operatorReference ?? null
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
