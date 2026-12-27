/*
 * BALABASE RESTORE TRUSTED CONTEXT RESOLVER
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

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

    if (typeof principalId !== "string" || principalId.trim() === "") {
      throw new Error("Authenticated principal is required");
    }

    if (
      identity.projectId !== projectId ||
      typeof identity.projectId !== "string"
    ) {
      throw new Error("Project authorization context mismatch");
    }

    if (
      typeof identity.resourceId !== "string" ||
      identity.resourceId.trim() === ""
    ) {
      throw new Error("Trusted restore resource is required");
    }

    if (
      !identity.securityContext ||
      typeof identity.securityContext !== "object"
    ) {
      throw new Error("Trusted security context is required");
    }

    if (
      typeof identity.operatorReference !== "string" ||
      identity.operatorReference.trim() === ""
    ) {
      throw new Error("Trusted operator reference is required");
    }

    return Object.freeze({
      source: "trusted-server-context",
      securityContext: identity.securityContext,
      principalId,
      projectId,
      action: "database.restore",
      resourceId: identity.resourceId,
      operatorReference: identity.operatorReference,
      operationId: randomUUID()
    });
  }
}
