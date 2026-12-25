
/*
 * BALABASE DATABASE RESTORE RECOVERY AUTHORIZATION ENFORCER
 * Version: 1.0.0
 *
 * Bridges trusted project authorization to restore execution.
 * Fails closed when identity, scope or authorization is invalid.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationEnforcer {
  constructor(options = {}) {
    const {
      provider,
      securityContextAuthenticator,
      maximumLifetimeMs = 300000
    } = options;

    if (
      !provider ||
      typeof provider.authorize !== "function" ||
      typeof provider.verify !== "function"
    ) {
      throw new TypeError("A valid authorization provider is required.");
    }

    if (
      !securityContextAuthenticator ||
      typeof securityContextAuthenticator.authenticateSession !==
        "function"
    ) {
      throw new TypeError("A trusted security context authenticator is required.");
    }

    if (
      !Number.isSafeInteger(maximumLifetimeMs) ||
      maximumLifetimeMs <= 0
    ) {
      throw new TypeError("Invalid authorization lifetime.");
    }

    this.provider = provider;
    this.securityContextAuthenticator = securityContextAuthenticator;
    this.maximumLifetimeMs = maximumLifetimeMs;
  }

  async enforce(request = {}) {
    const {
      sessionToken,
      projectId,
      resourceId,
      operatorReference
    } = request;

    if (
      typeof sessionToken !== "string" ||
      !sessionToken.trim()
    ) {
      throw new Error("Authenticated session is required.");
    }

    if (
      typeof projectId !== "string" ||
      !projectId.trim() ||
      typeof resourceId !== "string" ||
      !resourceId.trim()
    ) {
      throw new Error("Restore project and resource scope are required.");
    }

    if (
      typeof operatorReference !== "string" ||
      !operatorReference.trim()
    ) {
      throw new Error("Restore operator reference is required.");
    }

    const securityContext =
      await this.securityContextAuthenticator.authenticateSession(
        sessionToken
      );

    if (!securityContext) {
      throw new Error("Trusted authentication failed.");
    }

    const principalId = securityContext.userId;

    if (
      typeof principalId !== "string" ||
      !principalId.trim()
    ) {
      throw new Error("Authenticated principal is unavailable.");
    }

    const authorizationRequest = {
      securityContext,
      principalId,
      projectId,
      resourceId,
      action: "database.restore",
      operatorReference
    };

    const decision = await this.provider.authorize(
      authorizationRequest
    );

    if (
      !decision ||
      decision.authorized !== true ||
      decision.principalId !== principalId ||
      decision.projectId !== projectId ||
      decision.resourceId !== resourceId
    ) {
      throw new Error("Restore authorization denied.");
    }

    const verified = await this.provider.verify(
      decision,
      authorizationRequest
    );

    if (verified !== true) {
      throw new Error("Restore authorization verification failed.");
    }

    const now = Date.now();

    if (
      !Number.isSafeInteger(decision.issuedAt) ||
      !Number.isSafeInteger(decision.expiresAt) ||
      decision.expiresAt <= now ||
      decision.expiresAt - decision.issuedAt >
        this.maximumLifetimeMs
    ) {
      throw new Error("Restore authorization has expired or is invalid.");
    }

    return Object.freeze({
      authorized: true,
      authorizationId: decision.authorizationId,
      principalId,
      projectId,
      resourceId,
      action: decision.action,
      operatorReference,
      issuedAt: decision.issuedAt,
      expiresAt: decision.expiresAt
    });
  }
}
