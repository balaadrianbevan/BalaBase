/*
 * BALABASE TRUSTED IDENTITY RESOLVER
 * Version: 1.1.0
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
      throw new Error("Authenticated trusted identity is required");
    }

    const allowed = await this.authorizeProject({
      principalId: identity.principalId,
      securityContext: identity.securityContext,
      projectId,
      action: "database.restore",
      permission: "database:restore"
    });

    if (allowed !== true) {
      throw new Error("Project restore permission denied");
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
