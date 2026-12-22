/*
 * BALABASE AUTHORIZATION LIFECYCLE
 * Version: 1.0.0
 *
 * Integrates trusted decisions, verification,
 * revocation, replay protection and audit recording.
 *
 * Authorization fails closed on every failed check.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationLifecycle {
  constructor(options = {}) {
    const {
      providerAdapter,
      authorizationVerifier,
      revocationStore,
      replayStore,
      auditRecorder,
      requestValidator,
      clock = Date.now
    } = options;

    if (
      !providerAdapter ||
      typeof providerAdapter.authorize !== "function"
    ) {
      throw new TypeError("Trusted provider adapter required");
    }

    if (
      !authorizationVerifier ||
      typeof authorizationVerifier.verify !== "function"
    ) {
      throw new TypeError("Authorization verifier required");
    }

    if (
      !revocationStore ||
      typeof revocationStore.assertNotRevoked !== "function"
    ) {
      throw new TypeError("Revocation store required");
    }

    if (
      !replayStore ||
      typeof replayStore.claim !== "function"
    ) {
      throw new TypeError("Replay protection store required");
    }

    if (
      !auditRecorder ||
      typeof auditRecorder.record !== "function"
    ) {
      throw new TypeError("Authorization audit recorder required");
    }

    if (
      !requestValidator ||
      typeof requestValidator.validate !== "function"
    ) {
      throw new TypeError("Authorization request validator required");
    }

    if (typeof clock !== "function") {
      throw new TypeError("Valid clock required");
    }

    this.providerAdapter = providerAdapter;
    this.authorizationVerifier = authorizationVerifier;
    this.revocationStore = revocationStore;
    this.replayStore = replayStore;
    this.auditRecorder = auditRecorder;
    this.requestValidator = requestValidator;
    this.clock = clock;
  }

  async authorize(request = {}) {
    const requestResult =
      this.requestValidator.validate(request);

    if (!requestResult.valid) {
      throw new Error(
        `Invalid authorization request: ${
          requestResult.reasons.join(",")
        }`
      );
    }

    const expected = Object.freeze({
      principalId: request.principalId,
      action: request.action,
      resourceId: request.resourceId,
      projectId: request.projectId,
      operatorReference: request.operatorReference
    });

    const decision = await this.providerAdapter.authorize(
      expected
    );

    if (
      !decision ||
      decision.authorized !== true ||
      typeof decision.authorizationId !== "string" ||
      !decision.authorizationId.trim()
    ) {
      throw new Error("Trusted authorization decision required");
    }

    const verification =
      this.authorizationVerifier.verify(decision, expected);

    if (
      !verification ||
      verification.authorized !== true
    ) {
      throw new Error("Authorization verification failed");
    }

    await this.revocationStore.assertNotRevoked(
      decision.authorizationId
    );

    const now = this.clock();

    if (
      !Number.isSafeInteger(decision.expiresAt) ||
      decision.expiresAt <= now
    ) {
      throw new Error("Authorization has expired");
    }

    await this.replayStore.claim(
      decision.authorizationId,
      {
        expiresAt: decision.expiresAt,
        principalId: decision.principalId,
        action: decision.action,
        resourceId: decision.resourceId
      }
    );

    // Check again after claiming to narrow the
    // revocation-versus-consumption race window.
    await this.revocationStore.assertNotRevoked(
      decision.authorizationId
    );

    await this.auditRecorder.record({
      event: "authorization-consumed",
      authorizationId: decision.authorizationId,
      principalId: decision.principalId,
      action: decision.action,
      resourceId: decision.resourceId,
      operatorReference: decision.operatorReference,
      recordedAt: now,
      authorized: true
    });

    return Object.freeze({
      ...decision,
      consumed: true
    });
  }

  async revoke(authorizationId, evidence = {}) {
    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("Authorization ID required");
    }

    const record = await this.revocationStore.revoke(
      authorizationId,
      evidence
    );

    await this.auditRecorder.record({
      event: "authorization-revoked",
      authorizationId,
      operatorReference: evidence.operatorReference,
      reason: evidence.reason ?? "unspecified",
      recordedAt: this.clock(),
      authorized: false
    });

    return record;
  }
}
