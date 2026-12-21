
/*
 * BALABASE VERIFIED RESTORE RECONCILIATION SERVICE
 * Version: 1.0.0
 *
 * Requires successful database verification before
 * recording a restore-completed reconciliation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreVerifiedReconciliationService {
  constructor(options = {}) {
    const {
      verifier,
      reconciliationService
    } = options;

    if (
      !verifier ||
      typeof verifier.verify !== "function"
    ) {
      throw new TypeError(
        "A valid restore verifier is required"
      );
    }

    if (
      !reconciliationService ||
      typeof reconciliationService.reconcile !== "function"
    ) {
      throw new TypeError(
        "A valid reconciliation service is required"
      );
    }

    this.verifier = verifier;
    this.reconciliationService =
      reconciliationService;
  }

  reconcileVerifiedRestore(options = {}) {
    const {
      operationId,
      destinationPath,
      expectedSHA256,
      confirmManualReview
    } = options;

    if (
      typeof operationId !== "string" ||
      operationId.trim() === ""
    ) {
      throw new TypeError("operationId is required");
    }

    if (
      typeof destinationPath !== "string" ||
      destinationPath.trim() === ""
    ) {
      throw new TypeError("destinationPath is required");
    }

    if (confirmManualReview !== true) {
      throw new Error(
        "Explicit manual review confirmation is required"
      );
    }

    const verification = this.verifier.verify({
      databasePath: destinationPath,
      expectedSHA256
    });

    if (
      !verification ||
      verification.verified !== true ||
      typeof verification.evidenceReference !== "string" ||
      verification.evidenceReference.trim() === ""
    ) {
      throw new Error(
        "Restore verification did not produce valid evidence"
      );
    }

    const reconciliation =
      this.reconciliationService.reconcile({
        operationId,
        destinationPath,
        reconciliationStatus: "restore-completed",
        evidenceReference: verification.evidenceReference,
        confirmManualReview: true
      });

    return {
      verified: true,
      verification,
      reconciliation
    };
  }
}
