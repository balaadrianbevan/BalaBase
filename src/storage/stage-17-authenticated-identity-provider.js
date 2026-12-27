/*
 * BALABASE STAGE 17 AUTHENTICATED IDENTITY PROVIDER
 * Version: 1.0.0
 *
 * Obtains identity from trusted server-side
 * authentication context, never request body fields.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthenticatedIdentityProvider {
  constructor(options = {}) {
    if (typeof options.getTrustedIdentity !== "function") {
      throw new TypeError("Trusted identity provider is required.");
    }

    this.getTrustedIdentity = options.getTrustedIdentity;
  }

  async resolve(request) {
    if (!request || typeof request !== "object") {
      throw new TypeError("HTTP request is required.");
    }

    const identity = await this.getTrustedIdentity(request);

    if (!identity || typeof identity !== "object") {
      throw new Error("Authenticated identity is unavailable.");
    }

    const principalId = identity.principalId;
    const projectId = identity.projectId;

    if (
      typeof principalId !== "string" ||
      principalId.trim() === "" ||
      typeof projectId !== "string" ||
      projectId.trim() === ""
    ) {
      throw new Error("Authenticated identity is incomplete.");
    }

    return Object.freeze({
      principalId: principalId.trim(),
      projectId: projectId.trim(),
      operatorReference:
        typeof identity.operatorReference === "string"
          ? identity.operatorReference.trim()
          : null
    });
  }
}
