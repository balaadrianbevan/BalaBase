/*
 * BALABASE AUTHORIZATION POLICY EVALUATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationPolicyEvaluator {
  constructor(options = {}) {
    if (
      !options.snapshotVerifier ||
      typeof options.snapshotVerifier.verify !== "function"
    ) {
      throw new TypeError("Policy snapshot verifier is required");
    }

    this.snapshotVerifier = options.snapshotVerifier;
  }

  evaluate(snapshot, request = {}) {
    if (!this.snapshotVerifier.verify(snapshot)) {
      return Object.freeze({
        allowed: false,
        reason: "INVALID_POLICY_SNAPSHOT"
      });
    }

    if (
      typeof request.projectId !== "string" ||
      request.projectId !== snapshot.projectId
    ) {
      return Object.freeze({
        allowed: false,
        reason: "PROJECT_SCOPE_MISMATCH"
      });
    }

    if (
      typeof request.permission !== "string" ||
      !request.permission.trim()
    ) {
      return Object.freeze({
        allowed: false,
        reason: "INVALID_PERMISSION"
      });
    }

    const allowed = snapshot.permissions.includes(
      request.permission.trim()
    );

    return Object.freeze({
      allowed,
      reason: allowed ? null : "PERMISSION_NOT_GRANTED",
      policyId: snapshot.policyId,
      projectId: snapshot.projectId
    });
  }
}
