/*
 * BALABASE RESTORE AUTHORIZATION LIFECYCLE
 * Version: 1.5.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationLifecycle {
  constructor(options = {}) {
    const required = [
      ["providerAdapter", options.providerAdapter, "authorize"],
      ["authorizationVerifier", options.authorizationVerifier, "verify"],
      ["revocationStore", options.revocationStore, "assertNotRevoked"],
      ["replayStore", options.replayStore, "claim"],
      ["auditRecorder", options.auditRecorder, "record"],
      ["requestValidator", options.requestValidator, "validate"]
    ];

    for (const [name, object, method] of required) {
      if (!object || typeof object[method] !== "function") {
        throw new TypeError(`${name}.${method} is required.`);
      }
    }

    this.providerAdapter = options.providerAdapter;
    this.authorizationVerifier = options.authorizationVerifier;
    this.revocationStore = options.revocationStore;
    this.replayStore = options.replayStore;
    this.auditRecorder = options.auditRecorder;
    this.requestValidator = options.requestValidator;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function.");
    }
  }

  async authorize(request = {}) {
    const requestResult = this.requestValidator.validate(request);

    if (!requestResult || requestResult.valid !== true) {
      throw new Error("Authorization request validation failed.");
    }

    const expected = Object.freeze({
      principalId: request.principalId,
      action: request.action,
      resourceId: request.resourceId,
      projectId: request.projectId ?? null,
      operatorReference: request.operatorReference,
      ...(request.confirmation !== undefined
        ? { confirmation: request.confirmation }
        : {}),
      // This opaque object originates only from the session authenticator.
      // It is passed to the provider but never serialized into audit events.
      securityContext: request.securityContext
    });

    let decision;

    try {
      decision = await this.providerAdapter.authorize(expected);

      if (
        !decision ||
        decision.authorized !== true ||
        typeof decision.authorizationId !== "string" ||
        !decision.authorizationId.trim()
      ) {
        throw new Error("Authorization denied.");
      }

      const verified = await this.authorizationVerifier.verify(
        decision,
        expected
      );

      if (verified !== true && verified?.authorized !== true) {
        throw new Error("Authorization verification failed.");
      }

      await this.revocationStore.assertNotRevoked(
        decision.authorizationId
      );

      const now = this.clock();

      if (
        !Number.isSafeInteger(now) ||
        !Number.isSafeInteger(decision.expiresAt) ||
        decision.expiresAt <= now
      ) {
        throw new Error("Authorization has expired.");
      }

      const claim = await this.replayStore.claim(
        decision.authorizationId,
        {
          expiresAt: decision.expiresAt,
          principalId: expected.principalId,
          action: expected.action,
          resourceId: expected.resourceId,
          projectId: expected.projectId,
          operatorReference: expected.operatorReference
        }
      );

      if (!claim) {
        throw new Error("Authorization replay claim was not confirmed.");
      }

      await this.revocationStore.assertNotRevoked(
        decision.authorizationId
      );

      const consumedAt = this.clock();

      if (!Number.isSafeInteger(consumedAt)) {
        throw new Error("Authorization clock is invalid.");
      }

      await this.auditRecorder.record({
        eventType: "restore.authorization.consumed",
        authorizationId: decision.authorizationId,
        principalId: expected.principalId,
        action: expected.action,
        resourceId: expected.resourceId,
        projectId: expected.projectId,
        operatorReference: expected.operatorReference,
        authorized: true,
        consumedAt
      });

      return Object.freeze({
        ...decision,
        consumed: true,
        consumedAt
      });
    } catch (error) {
      try {
        await this.auditRecorder.record({
          eventType: "restore.authorization.failed",
          authorizationId: decision?.authorizationId ?? null,
          principalId: expected.principalId,
          action: expected.action,
          resourceId: expected.resourceId,
          projectId: expected.projectId,
          authorized: false,
          reason: String(error?.message ?? "Authorization failed").slice(0, 500)
        });
      } catch {
        // Audit failure must never turn a denied request into approval.
      }

      throw error;
    }
  }

  async revoke(authorizationId, options = {}) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required.");
    }

    if (
      typeof options.operatorReference !== "string" ||
      !options.operatorReference.trim()
    ) {
      throw new TypeError("operatorReference is required.");
    }

    const result = await this.revocationStore.revoke(
      authorizationId,
      {
        operatorReference: options.operatorReference,
        reason: options.reason ?? "Authorization revoked"
      }
    );

    await this.auditRecorder.record({
      eventType: "restore.authorization.revoked",
      authorizationId,
      operatorReference: options.operatorReference,
      reason: options.reason ?? "Authorization revoked",
      authorized: false
    });

    return Object.freeze({
      authorizationId,
      revoked: true,
      record: result
    });
  }
}
