/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION VERIFIER
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationVerifier {
  constructor({
    permissionPolicy,
    decisionValidator,
    scopeValidator,
    clock = Date.now
  } = {}) {
    if (
      !permissionPolicy ||
      typeof permissionPolicy.allows !== "function"
    ) {
      throw new TypeError("Permission policy is required.");
    }

    if (
      !decisionValidator ||
      typeof decisionValidator.validate !== "function"
    ) {
      throw new TypeError("Decision validator is required.");
    }

    if (
      !scopeValidator ||
      typeof scopeValidator.validate !== "function"
    ) {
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

  async verify(decision, expected = {}) {
    try {
      const allowed = await this.permissionPolicy.allows(
        expected.action,
        expected
      );

      if (allowed !== true) {
        return false;
      }

      const validation = this.decisionValidator.validate(
        decision,
        expected
      );

      if (!validation || validation.valid !== true) {
        return false;
      }

      const scope = this.scopeValidator.validate(
        decision,
        expected
      );

      if (!scope || scope.valid !== true) {
        return false;
      }

      const verifiedAt = this.clock();

      if (!Number.isSafeInteger(verifiedAt)) {
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }
}
