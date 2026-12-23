/*
 * BALABASE STAGE 17 TRUSTED PRINCIPAL RESOLVER
 * Version: 1.0.0
 *
 * Resolves identity exclusively from trusted
 * server-side authentication context.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17TrustedPrincipalResolver {
  constructor(options = {}) {
    if (typeof options.resolve !== "function") {
      throw new TypeError("Trusted identity resolver is required.");
    }

    this.resolveTrustedIdentity = options.resolve;
  }

  async resolve(request) {
    if (!request || typeof request !== "object") {
      throw new TypeError("Request is required.");
    }

    const identity = await this.resolveTrustedIdentity(request);

    if (!identity || typeof identity !== "object") {
      throw new Error("Trusted identity could not be established.");
    }

    const principalId = identity.principalId;

    if (
      typeof principalId !== "string" ||
      principalId.trim() === ""
    ) {
      throw new Error("Trusted principal identifier is invalid.");
    }

    if (
      typeof identity.projectId !== "string" ||
      identity.projectId.trim() === ""
    ) {
      throw new Error("Trusted project context is required.");
    }

    return Object.freeze({
      principalId: principalId.trim(),
      projectId: identity.projectId.trim(),
      operatorReference:
        typeof identity.operatorReference === "string"
          ? identity.operatorReference.trim()
          : null
    });
  }
}
