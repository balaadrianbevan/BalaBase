
/*
 * BALABASE RECOVERY EXECUTION GATE
 * Version: 1.1.0
 *
 * Requires explicit request, trusted authorization,
 * verified integrity and active ownership evidence.
 *
 * This gate does not execute recovery.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryExecutionGate {
  constructor(options = {}) {
    if (
      !options.authorizationVerifier ||
      typeof options.authorizationVerifier.verify !== "function"
    ) {
      throw new TypeError("Authorization verifier required");
    }

    this.authorizationVerifier = options.authorizationVerifier;
  }

  assess(options = {}) {
    const reasons = [];

    if (options.explicitlyRequested !== true) {
      reasons.push("explicit-request-required");
    }

    if (!options.integrity || options.integrity.valid !== true) {
      reasons.push("integrity-not-confirmed");
    }

    if (!options.ownership || options.ownership.owned !== true) {
      reasons.push("ownership-not-confirmed");
    }

    let authorization = {
      authorized: false,
      reasons: ["authorization-not-confirmed"]
    };

    try {
      authorization = this.authorizationVerifier.verify(
        options.authorizationDecision,
        options.expectedAuthorization ?? {}
      );
    } catch {
      reasons.push("authorization-verification-error");
    }

    const authorized =
      authorization === true ||
      authorization?.authorized === true;

    if (!authorized) {
      reasons.push("authorization-not-confirmed");
    }

    return {
      permittedToConsider:
        reasons.length === 0 && authorized === true,
      reasons,
      automaticRecovery: false,
      automaticRedelivery: false,
      assessedAt: Date.now()
    };
  }
}