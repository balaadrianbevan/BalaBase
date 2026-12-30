/*
 * BALABASE FAILURE-CLOSED GUARD
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17FailureClosedGuard {
  constructor(options = {}) {
    this.auditRecorder = options.auditRecorder ?? null;
  }

  async execute(operation, metadata = {}) {
    if (typeof operation !== "function") {
      throw new TypeError("Operation must be a function");
    }

    try {
      const result = await operation();

      if (result === undefined) {
        throw new Error("Operation returned no confirmation");
      }

      return result;
    } catch (error) {
      if (this.auditRecorder) {
        try {
          await this.auditRecorder.record({
            eventType: "failed",
            authorizationId:
              metadata.authorizationId ?? "unknown",
            principalId: metadata.principalId ?? null,
            projectId: metadata.projectId ?? null,
            resourceId: metadata.resourceId ?? null,
            authorized: false,
            reason: "EXECUTION_FAILED"
          });
        } catch (auditError) {
          throw new AggregateError(
            [error, auditError],
            "Operation and failure audit both failed"
          );
        }
      }

      throw error;
    }
  }
}
