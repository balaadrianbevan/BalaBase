/*
 * BALABASE RESTORE TRUSTED CONTEXT RESOLVER
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import {
  getTrustedUserId,
  isTrustedSecurityContext
} from "../../security/security-context.js";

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

    if (!isTrustedSecurityContext(identity.securityContext)) {
      throw new Error("A genuine, unexpired trusted security context is required");
    }

    const principalId = getTrustedUserId(identity.securityContext);

    if (
      typeof principalId !== "string" ||
      principalId.trim() === "" ||
      (
        identity.principalId !== undefined &&
        identity.principalId !== principalId
      )
    ) {
      throw new Error("Authenticated principal does not match the trusted session");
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
