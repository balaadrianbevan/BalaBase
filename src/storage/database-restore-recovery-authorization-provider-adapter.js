/*
 * BALABASE RESTORE AUTHORIZATION PROVIDER ADAPTER
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationProviderAdapter {
  constructor({ provider } = {}) {
    if (
      !provider ||
      typeof provider.authorize !== "function" ||
      typeof provider.verify !== "function"
    ) {
      throw new TypeError("A trusted authorization provider is required.");
    }

    this.provider = provider;
  }

  async authorize(request = {}) {
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.principalId !== "string" ||
      !request.principalId.trim() ||
      typeof request.action !== "string" ||
      !request.action.trim() ||
      typeof request.resourceId !== "string" ||
      !request.resourceId.trim()
    ) {
      throw new TypeError("A valid authorization request is required.");
    }

    const decision = await this.provider.authorize(
      Object.freeze({ ...request })
    );

    if (!decision || typeof decision !== "object") {
      throw new Error("Authorization provider returned no decision.");
    }

    const verified = await this.provider.verify(
      decision,
      request
    );

    if (verified !== true) {
      throw new Error("Authorization evidence verification failed.");
    }

    if (decision.authorized !== true) {
      throw new Error("Authorization denied by provider.");
    }

    return Object.freeze({ ...decision });
  }

  async verify(decision, request = {}) {
    return (
      await this.provider.verify(decision, request)
    ) === true;
  }
}