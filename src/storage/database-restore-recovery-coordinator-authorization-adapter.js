
/*
 * BALABASE RESTORE COORDINATOR AUTHORIZATION ADAPTER
 * Version: 1.0.0
 *
 * Bridges trusted security contexts to the restore
 * authorization provider.
 *
 * Never trusts client-supplied principal identifiers.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  getTrustedUserId,
  isTrustedSecurityContext
} from "../security/security-context.js";

const RESTORE_ACTION = "database.restore";

function requireFunction(value, name) {
  if (typeof value !== "function") {
    throw new TypeError(`${name} must be a function.`);
  }
}

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }

  return value.trim();
}

export class DatabaseRestoreRecoveryCoordinatorAuthorizationAdapter {
  constructor(options = {}) {
    const { provider } = options;

    if (!provider || typeof provider !== "object") {
      throw new TypeError("A restore authorization provider is required.");
    }

    requireFunction(provider.authorize, "provider.authorize");
    requireFunction(provider.verify, "provider.verify");

    this.provider = provider;
    Object.freeze(this);
  }

  async enforce(request = {}) {
    const {
      securityContext,
      projectId,
      resourceId,
      operatorReference
    } = request;

    if (!isTrustedSecurityContext(securityContext)) {
      throw new Error("A trusted security context is required.");
    }

    const principalId = getTrustedUserId(securityContext);

    if (
      typeof principalId !== "string" ||
      principalId.trim().length === 0
    ) {
      throw new Error("Trusted principal identity is unavailable.");
    }

    const trustedProjectId = requireNonEmptyString(
      projectId,
      "projectId"
    );

    const trustedResourceId = requireNonEmptyString(
      resourceId,
      "resourceId"
    );

    const trustedOperatorReference = requireNonEmptyString(
      operatorReference,
      "operatorReference"
    );

    const authorizationRequest = Object.freeze({
      securityContext,
      projectId: trustedProjectId,
      resourceId: trustedResourceId,
      action: RESTORE_ACTION,
      operatorReference: trustedOperatorReference
    });

    const decision = await this.provider.authorize(
      authorizationRequest
    );

    if (!decision || decision.authorized !== true) {
      throw new Error("Database restore authorization denied.");
    }

    if (decision.principalId !== principalId) {
      throw new Error("Authorization principal mismatch.");
    }

    if (decision.projectId !== trustedProjectId) {
      throw new Error("Authorization project mismatch.");
    }

    if (decision.resourceId !== trustedResourceId) {
      throw new Error("Authorization resource mismatch.");
    }

    if (decision.action !== RESTORE_ACTION) {
      throw new Error("Authorization action mismatch.");
    }

    const verified = await this.provider.verify(
      decision,
      authorizationRequest
    );

    if (verified !== true) {
      throw new Error("Database restore authorization verification failed.");
    }

    return Object.freeze({
      authorized: true,
      authorizationId: decision.authorizationId,
      principalId,
      projectId: trustedProjectId,
      resourceId: trustedResourceId,
      action: RESTORE_ACTION,
      operatorReference: trustedOperatorReference,
      issuedAt: decision.issuedAt,
      expiresAt: decision.expiresAt
    });
  }
}
