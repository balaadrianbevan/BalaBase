/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION VERIFIER
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationVerifier {
  constructor({
    permissionPolicy, decisionValidator, scopeValidator, clock = Date.now
  } = {}) {
    if (!permissionPolicy || typeof permissionPolicy.allows !== "function") {
      throw new TypeError("Permission policy is required.");
    }
    if (!decisionValidator || typeof decisionValidator.validate !== "function") {
      throw new TypeError("Decision validator is required.");
    }
    if (!scopeValidator || typeof scopeValidator.validate !== "function") {
      throw new TypeError("Resource scope validator is required.");
    }
    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }
    this.permissionPolicy = permissionPolicy;
    this.decisionValidator = decisionValidator;
    this.scopeValidator = scopeValidator;
    this.clock = clock;
  }

  verify(decision, expected = {}) {
    const deny = (reason) => Object.freeze({
      authorized: false,
      reason,
      verifiedAt: null
    });

    try {
      if (this.permissionPolicy.allows(expected.action, expected) !== true) {
        return deny("permission-denied");
      }
      const validation = this.decisionValidator.validate(decision, expected);
      if (!validation || validation.valid !== true) {
        return deny("decision-invalid");
      }
      const scope = this.scopeValidator.validate(decision, expected);
      if (!scope || scope.valid !== true) {
        return deny("resource-scope-invalid");
      }
      const verifiedAt = this.clock();
      if (!Number.isSafeInteger(verifiedAt) || verifiedAt < 0) {
        return deny("verification-clock-invalid");
      }
      return Object.freeze({ authorized: true, reason: null, verifiedAt });
    } catch {
      return deny("verification-failed");
    }
  }
}