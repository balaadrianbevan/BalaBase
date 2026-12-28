/*
 * BALABASE AUTHORIZATION RUNTIME BRIDGE
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationRuntimeBridge {
  constructor(options = {}) {
    if (typeof options.authorizationLifecycle?.authorize !== "function") {
      throw new TypeError("A valid authorization lifecycle is required");
    }

    this.lifecycle = options.authorizationLifecycle;
  }

  async authorize(context = {}) {
    const required = [
      "principalId",
      "projectId",
      "action",
      "resourceId",
      "operatorReference"
    ];

    for (const field of required) {
      if (
        typeof context[field] !== "string" ||
        context[field].trim() === ""
      ) {
        throw new TypeError(
          `Trusted authorization context requires ${field}`
        );
      }
    }

    if (context.source !== "trusted-server-context") {
      throw new Error("Untrusted authorization context rejected");
    }

    if (!context.securityContext || typeof context.securityContext !== "object") {
      throw new Error("Trusted security context is required");
    }

    const decision = await this.lifecycle.authorize({
      principalId: context.principalId,
      projectId: context.projectId,
      action: context.action,
      resourceId: context.resourceId,
      operatorReference: context.operatorReference,
      securityContext: context.securityContext
    });

    if (
      !decision ||
      decision.consumed !== true ||
      typeof decision.authorizationId !== "string" ||
      decision.authorizationId.trim() === ""
    ) {
      throw new Error("Authorization decision was not valid or consumed");
    }

    return Object.freeze({
      authorizationId: decision.authorizationId,
      principalId: context.principalId,
      projectId: context.projectId,
      action: context.action,
      resourceId: context.resourceId,
      consumed: true
    });
  }
}
