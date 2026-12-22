
/*
 * BALABASE RECOVERY AUTHORIZATION VERIFIER
 * Version: 1.0.0
 *
 * Combines permission, decision and resource checks.
 * Denies access when any verification fails.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationVerifier {
  constructor(options = {}) {
    const {
      permissionPolicy,
      decisionValidator,
      scopeValidator
    } = options;

    if (
      !permissionPolicy ||
      typeof permissionPolicy.allows !== "function" ||
      !decisionValidator ||
      typeof decisionValidator.validate !== "function" ||
      !scopeValidator ||
      typeof scopeValidator.validate !== "function"
    ) {
      throw new TypeError("Complete authorization dependencies required");
    }

    this.permissionPolicy = permissionPolicy;
    this.decisionValidator = decisionValidator;
    this.scopeValidator = scopeValidator;
  }

  verify(decision, expected = {}) {
    const reasons = [];

    if (!this.permissionPolicy.allows(expected.action)) {
      reasons.push("permission-denied");
    }

    const validation = this.decisionValidator.validate(
      decision,
      expected
    );

    if (!validation.valid) {
      reasons.push(...validation.reasons);
    }

    const scope = this.scopeValidator.validate(
      decision,
      { resourceId: expected.resourceId }
    );

    if (!scope.valid) {
      reasons.push(scope.reason);
    }

    return {
      authorized: reasons.length === 0,
      reasons,
      verifiedAt: Date.now()
    };
  }
}
