
/*
 * BALABASE RECOVERY AUTHORIZATION CONTEXT
 * Version: 1.0.0
 *
 * Creates immutable, validated authorization contexts.
 * Context creation does not grant permission.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

export class DatabaseRestoreRecoveryAuthorizationContext {
  static create(options = {}) {
    const {
      principalId,
      principalType,
      action,
      resourceId,
      operatorReference,
      issuedAt = Date.now(),
      expiresAt,
      authorizationId = randomUUID()
    } = options;

    if (
      typeof principalId !== "string" ||
      !principalId.trim()
    ) {
      throw new TypeError("Valid principalId is required");
    }

    if (!["user", "service"].includes(principalType)) {
      throw new TypeError("Invalid principalType");
    }

    if (
      typeof action !== "string" ||
      !action.trim()
    ) {
      throw new TypeError("Valid action is required");
    }

    if (
      typeof resourceId !== "string" ||
      !resourceId.trim()
    ) {
      throw new TypeError("Valid resourceId is required");
    }

    if (
      typeof operatorReference !== "string" ||
      !operatorReference.trim()
    ) {
      throw new TypeError("Operator reference is required");
    }

    if (
      !Number.isSafeInteger(issuedAt) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= issuedAt
    ) {
      throw new TypeError("Invalid authorization lifetime");
    }

    return Object.freeze({
      authorizationId,
      principalId: principalId.trim(),
      principalType,
      action: action.trim(),
      resourceId: resourceId.trim(),
      operatorReference: operatorReference.trim(),
      issuedAt,
      expiresAt
    });
  }
}
