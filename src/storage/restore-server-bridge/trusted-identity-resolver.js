/*
 * BALABASE TRUSTED IDENTITY RESOLVER
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

export class TrustedIdentityResolver {
  constructor(options = {}) {
    for (const name of [
      "authenticate",
      "authorizeProject",
      "resolveResourceId"
    ]) {
      if (typeof options[name] !== "function") {
        throw new TypeError(`${name} must be a function`);
      }
    }

    this.authenticate = options.authenticate;
    this.authorizeProject = options.authorizeProject;
    this.resolveResourceId = options.resolveResourceId;
  }

  async resolve(request, projectId, restoreRequest) {
    const identity = await this.authenticate(request);

    if (
      !identity ||
      typeof identity.principalId !== "string" ||
      identity.principalId.trim() === "" ||
      !identity.securityContext ||
      typeof identity.securityContext !== "object"
    ) {
      const error = new Error("Authenticated trusted identity is required");
      error.statusCode = 401;
      throw error;
    }

    let allowed;
    try {
      allowed = await this.authorizeProject({
        principalId: identity.principalId,
        securityContext: identity.securityContext,
        projectId,
        action: "database.restore",
        permission: "database:restore"
      });
    } catch (cause) {
      if (
        cause?.code === "PERMISSION_DENIED" ||
        cause?.code === "PROJECT_ACCESS_DENIED" ||
        cause?.code === "PROJECT_NOT_FOUND"
      ) {
        const error = new Error("Project restore permission denied");
        error.statusCode = 403;
        error.code = "PROJECT_ACCESS_DENIED";
        throw error;
      }
      throw cause;
    }

    if (allowed !== true) {
      const error = new Error("Project restore permission denied");
      error.statusCode = 403;
      error.code = "PROJECT_ACCESS_DENIED";
      throw error;
    }

    const resourceId = await this.resolveResourceId({
      request,
      projectId,
      restoreRequest
    });

    if (
      typeof resourceId !== "string" ||
      resourceId.trim() === ""
    ) {
      throw new Error("Restore resource could not be resolved");
    }

    return Object.freeze({
      principalId: identity.principalId,
      securityContext: identity.securityContext,
      projectId,
      resourceId,
      operatorReference: `restore-http:${randomUUID()}`
    });
  }
}
