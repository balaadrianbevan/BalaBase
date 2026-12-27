/*
 * BALABASE OUTBOX OWNERSHIP VERIFIER
 * Version: 1.0.0
 *
 * Requires explicit ownership evidence before mutation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryOutboxOwnershipVerifier {
  constructor(options = {}) {
    this.ownershipGuard = options.ownershipGuard;

    if (
      !this.ownershipGuard ||
      typeof this.ownershipGuard.assertOwned !== "function"
    ) {
      throw new TypeError("ownershipGuard is required");
    }
  }

  verify() {
    try {
      this.ownershipGuard.assertOwned();

      return {
        authorized: true,
        verifiedAt: Date.now()
      };
    } catch (error) {
      return {
        authorized: false,
        verifiedAt: Date.now(),
        reason: error.message,
        code: error.code ?? "OWNERSHIP_CHECK_FAILED"
      };
    }
  }

  execute(operation) {
    if (typeof operation !== "function") {
      throw new TypeError("operation must be a function");
    }

    const verification = this.verify();

    if (!verification.authorized) {
      const error = new Error(
        "Outbox mutation denied: ownership not verified"
      );

      error.code = "BALABASE_OUTBOX_MUTATION_DENIED";
      throw error;
    }

    const result = operation();

    if (result && typeof result.then === "function") {
      throw new TypeError(
        "Ownership-guarded operations must be synchronous"
      );
    }

    return result;
  }
}
