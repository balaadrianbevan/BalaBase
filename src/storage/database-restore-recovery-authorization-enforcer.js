/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION ENFORCER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationEnforcer {
  constructor(options = {}) {
    const {
      provider,
      revocationStorage,
      replayStorage,
      auditRecorder,
      permissionPolicy,
      requestValidator,
      decisionValidator,
      resourceScopeValidator,
      clock = () => Date.now()
    } = options;

    if (!provider || typeof provider.authorize !== "function") {
      throw new TypeError("Authorization provider is required.");
    }

    if (
      !revocationStorage ||
      typeof revocationStorage.get !== "function"
    ) {
      throw new TypeError("Revocation storage is required.");
    }

    if (
      !replayStorage ||
      typeof replayStorage.putIfAbsent !== "function"
    ) {
      throw new TypeError("Replay storage is required.");
    }

    if (!auditRecorder || typeof auditRecorder.record !== "function") {
      throw new TypeError("Audit recorder is required.");
    }

    if (!permissionPolicy || typeof permissionPolicy.allows !== "function") {
      throw new TypeError("Permission policy is required.");
    }

    this.provider = provider;
    this.revocationStorage = revocationStorage;
    this.replayStorage = replayStorage;
    this.auditRecorder = auditRecorder;
    this.permissionPolicy = permissionPolicy;
    this.requestValidator = requestValidator;
    this.decisionValidator = decisionValidator;
    this.resourceScopeValidator = resourceScopeValidator;
    this.clock = clock;
  }

  async enforce(request = {}) {
    try {
      this.requestValidator?.validate(request);

      const policyAllowed = await this.permissionPolicy.allows({
        principalId: request.principalId,
        action: "database.restore",
        resourceId: request.resourceId,
        projectId: request.projectId
      });

      if (policyAllowed !== true) {
        throw new Error("Permission policy denied database restore.");
      }

      this.resourceScopeValidator?.validate({
        requestedResourceId: request.resourceId,
        decisionResourceId: request.resourceId,
        projectId: request.projectId
      });

      const decision = await this.provider.authorize({
        ...request,
        action: "database.restore"
      });

      this.decisionValidator?.validate(decision);

      const verified = await this.provider.verify(decision, {
        ...request,
        action: "database.restore"
      });

      if (verified !== true) {
        throw new Error("Authorization decision verification failed.");
      }

      const revoked = await this.revocationStorage.get(
        decision.authorizationId
      );

      if (revoked) {
        throw new Error("Authorization has been revoked.");
      }

      const now = this.clock();

      if (
        !Number.isSafeInteger(now) ||
        decision.expiresAt <= now
      ) {
        throw new Error("Authorization decision has expired.");
      }

      const replayAccepted = await this.replayStorage.putIfAbsent(
        decision.authorizationId,
        decision.expiresAt
      );

      if (replayAccepted !== true) {
        throw new Error("Authorization replay was detected.");
      }

      this.auditRecorder.record({
        eventType: "restore.authorization.accepted",
        authorizationId: decision.authorizationId,
        principalId: decision.principalId,
        resourceId: decision.resourceId,
        evidence: {
          projectId: decision.projectId,
          action: decision.action,
          issuedAt: decision.issuedAt,
          expiresAt: decision.expiresAt
        }
      });

      return Object.freeze({
        authorized: true,
        authorizationId: decision.authorizationId,
        principalId: decision.principalId,
        projectId: decision.projectId,
        resourceId: decision.resourceId,
        expiresAt: decision.expiresAt
      });
    } catch (error) {
      try {
        this.auditRecorder.record({
          eventType: "restore.authorization.denied",
          principalId: request.principalId ?? null,
          resourceId: request.resourceId ?? null,
          evidence: {
            reason: String(error?.message ?? "Authorization failed")
              .slice(0, 500)
          }
        });
      } catch {
        // An audit failure must never turn a denied request into approval.
      }

      throw error;
    }
  }
}
