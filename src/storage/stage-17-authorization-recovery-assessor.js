/*
 * BALABASE AUTHORIZATION RECOVERY ASSESSOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationRecoveryAssessor {
  constructor(options = {}) {
    if (
      !options.journal ||
      typeof options.journal.getIncompleteOperations !== "function"
    ) {
      throw new TypeError("Operation journal is required");
    }

    this.journal = options.journal;
  }

  async assess() {
    const incomplete =
      await this.journal.getIncompleteOperations();

    const operations = incomplete.map(record =>
      Object.freeze({
        operationId: record.operationId,
        authorizationId: record.authorizationId,
        destinationPath: record.destinationPath,
        status: "requires_manual_reconciliation",
        automaticExecutionAllowed: false
      })
    );

    return Object.freeze({
      healthy: operations.length === 0,
      incompleteCount: operations.length,
      automaticRecoveryPerformed: false,
      operations: Object.freeze(operations)
    });
  }
}
