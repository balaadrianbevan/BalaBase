/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME HEALTH CHECK
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreAuthorizationRuntimeHealthCheck {
  static inspect(runtime) {
    const problems = [];

    if (!runtime || typeof runtime !== "object") {
      return Object.freeze({
        healthy: false,
        status: "unavailable",
        problems: Object.freeze(["Runtime is unavailable."])
      });
    }

    if (
      !runtime.state ||
      typeof runtime.state.assertReady !== "function"
    ) {
      problems.push("Runtime state interface is unavailable.");
    } else {
      try {
        runtime.state.assertReady();
      } catch {
        problems.push("Runtime is not ready.");
      }
    }

    const persistence = runtime.persistence;

    if (
      !persistence ||
      !persistence.revocationStorage ||
      typeof persistence.revocationStorage.get !== "function"
    ) {
      problems.push("Revocation persistence is unavailable.");
    }

    if (
      !persistence ||
      !persistence.replayStorage ||
      typeof persistence.replayStorage.putIfAbsent !== "function"
    ) {
      problems.push("Replay persistence is unavailable.");
    }

    if (
      !persistence ||
      !persistence.auditRecorder ||
      typeof persistence.auditRecorder.record !== "function"
    ) {
      problems.push("Audit persistence is unavailable.");
    }

    if (
      !runtime.authorization ||
      typeof runtime.authorization.authorize !== "function" ||
      typeof runtime.authorization.verify !== "function"
    ) {
      problems.push("Authorization provider is unavailable.");
    }

    return Object.freeze({
      healthy: problems.length === 0,
      status: problems.length === 0 ? "ready" : "degraded",
      problems: Object.freeze(problems)
    });
  }
}
