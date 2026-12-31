/*
 * BALABASE PLATFORM OPERATOR AUTHORIZATION
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 *
 * This is a separate global-operations trust boundary. Project ownership
 * and project membership never grant platform-operator privileges.
 */

import { randomUUID } from "node:crypto";
import {
  getTrustedUserId,
  isTrustedSecurityContext
} from "./security-context.js";

export const PLATFORM_OPERATIONS = Object.freeze({
  DATABASE_RESTORE: "platform.database.restore"
});

function normalizeOperatorIds(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new TypeError("At least one explicitly configured platform operator ID is required.");
  }

  const normalized = values.map(value => {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.trim().length > 128
    ) {
      throw new TypeError("Platform operator IDs must be non-empty strings of at most 128 characters.");
    }
    return value.trim();
  });

  if (new Set(normalized).size !== normalized.length) {
    throw new TypeError("Duplicate platform operator IDs are not allowed.");
  }

  return new Set(normalized);
}

export function parsePlatformOperatorIds(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("BALABASE_PLATFORM_OPERATOR_IDS must explicitly identify platform operators.");
  }

  const ids = value.split(",").map(item => item.trim());
  if (ids.some(item => !item)) {
    throw new TypeError("BALABASE_PLATFORM_OPERATOR_IDS contains an empty entry.");
  }

  return [...normalizeOperatorIds(ids)];
}

export class PlatformOperatorAuthorization {
  constructor(options = {}) {
    this.operatorIds = normalizeOperatorIds(options.operatorIds);
    this.clock = options.clock ?? Date.now;
    this.maximumLifetimeMs = options.maximumLifetimeMs ?? 120000;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function.");
    }
    if (
      !Number.isSafeInteger(this.maximumLifetimeMs) ||
      this.maximumLifetimeMs < 1000 ||
      this.maximumLifetimeMs > 300000
    ) {
      throw new RangeError("maximumLifetimeMs must be between 1000 and 300000.");
    }
  }

  #trustedOperator(context) {
    if (!isTrustedSecurityContext(context)) {
      throw new Error("A genuine, unexpired trusted security context is required.");
    }

    const principalId = getTrustedUserId(context);
    if (!principalId || !this.operatorIds.has(principalId)) {
      throw new Error("Platform operator authorization denied.");
    }
    return principalId;
  }

  isOperator(securityContext) {
    try {
      this.#trustedOperator(securityContext);
      return true;
    } catch {
      return false;
    }
  }

  authorize(request = {}) {
    const principalId = this.#trustedOperator(request.securityContext);

    if (request.action !== PLATFORM_OPERATIONS.DATABASE_RESTORE) {
      throw new Error("Unsupported platform operation.");
    }

    if (
      request.confirmation !== "RESTORE_ALL_DATABASES" ||
      typeof request.operatorReference !== "string" ||
      !request.operatorReference.trim() ||
      request.operatorReference.length > 200
    ) {
      throw new Error("Explicit global-recovery confirmation and operator reference are required.");
    }

    const issuedAt = this.clock();
    if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) {
      throw new Error("Invalid authorization clock.");
    }

    return Object.freeze({
      authorizationId: randomUUID(),
      principalId,
      action: PLATFORM_OPERATIONS.DATABASE_RESTORE,
      scope: "platform",
      operatorReference: request.operatorReference.trim(),
      issuedAt,
      expiresAt: issuedAt + this.maximumLifetimeMs
    });
  }

  verify(decision, request = {}) {
    try {
      const principalId = this.#trustedOperator(request.securityContext);
      const now = this.clock();

      return Boolean(
        decision &&
        decision.principalId === principalId &&
        decision.action === PLATFORM_OPERATIONS.DATABASE_RESTORE &&
        request.action === PLATFORM_OPERATIONS.DATABASE_RESTORE &&
        decision.scope === "platform" &&
        decision.operatorReference === request.operatorReference &&
        Number.isSafeInteger(decision.issuedAt) &&
        Number.isSafeInteger(decision.expiresAt) &&
        decision.issuedAt <= now &&
        decision.expiresAt > now &&
        decision.expiresAt - decision.issuedAt <= this.maximumLifetimeMs
      );
    } catch {
      return false;
    }
  }
}
