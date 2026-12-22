
/*
 * BALABASE AUTHORIZATION PROVIDER ADAPTER
 * Version: 1.0.0
 *
 * Delegates authorization decisions to a trusted
 * application-controlled provider.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAuthorizationProviderAdapter {
  constructor(options = {}) {
    const { provider } = options;

    if (
      !provider ||
      typeof provider.authorize !== "function" ||
      typeof provider.verify !== "function"
    ) {
      throw new TypeError(
        "Trusted authorization provider is required"
      );
    }

    this.provider = provider;
  }

  async authorize(request = {}) {
    if (
      typeof request.principalId !== "string" ||
      typeof request.action !== "string" ||
      typeof request.resourceId !== "string"
    ) {
      throw new TypeError("Invalid authorization request");
    }

    const decision = await this.provider.authorize(
      Object.freeze({ ...request })
    );

    if (!decision || typeof decision !== "object") {
      throw new Error("Authorization provider returned no decision");
    }

    const verified = await this.provider.verify(
      decision,
      request
    );

    if (verified !== true) {
      throw new Error("Authorization evidence verification failed");
    }

    if (decision.authorized !== true) {
      throw new Error("Authorization denied");
    }

    return Object.freeze({ ...decision });
  }

  async verify(decision, request) {
    return (
      await this.provider.verify(decision, request)
    ) === true;
  }
}
