/*
 * BALABASE RESTORE TRUSTED CONTEXT RESOLVER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import { getTrustedUserId, isTrustedSecurityContext } from "../../security/security-context.js";

export class RestoreTrustedContextResolver {
  constructor(options = {}) {
    if (typeof options.identityResolver !== "function") {
      throw new TypeError("Trusted identity resolver is required");
    }

    this.identityResolver = options.identityResolver;
  }

  async resolve(request, projectId, restoreRequest) {
    const identity = await this.identityResolver(
      request,
      projectId,
      restoreRequest
    );

    if (!identity || typeof identity !== "object") {
      throw new Error("Trusted identity could not be established");
    }

    const principalId = identity.principalId;

    if (
      typeof principalId !== "string" ||
      principalId.trim() === ""
    ) {
      throw new Error("Authenticated principal is required");
    }

    if (
      identity.projectId !== projectId ||
      typeof identity.projectId !== "string"
    ) {
      throw new Error("Project authorization context mismatch");
    }

    if (!isTrustedSecurityContext(identity.securityContext)) {
      throw new Error("A genuine, unexpired trusted security context is required");
    }
    if (getTrustedUserId(identity.securityContext) !== principalId) {
      throw new Error("The restore principal does not match the trusted session");
    }

    if (
      typeof identity.resourceId !== "string" ||
      identity.resourceId.trim() === ""
    ) {
      throw new Error("Trusted restore resource is required");
    }

    if (
      identity.operatorReference !== undefined &&
      (
        typeof identity.operatorReference !== "string" ||
        identity.operatorReference.trim() === ""
      )
    ) {
      throw new Error("Invalid operator reference");
    }

    return Object.freeze({
      source: "trusted-server-context",
      principalId,
      projectId,
      action: "database.restore",
      resourceId: identity.resourceId,
      operatorReference: identity.operatorReference,
      securityContext: identity.securityContext,
      operationId: randomUUID()
    });
  }
}
