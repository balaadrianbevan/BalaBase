
/*
 * BALABASE NOTIFICATION AUTHORIZATION ADAPTER
 * Version: 1.0.0
 *
 * Verifies worker authorization through a trusted provider.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationAuthorizationAdapter {
  constructor(options = {}) {
    if (
      !options.authorizationProvider ||
      typeof options.authorizationProvider.authorize !== "function"
    ) {
      throw new TypeError("Trusted authorization provider required");
    }

    this.authorizationProvider = options.authorizationProvider;
  }

  async authorize(options = {}) {
    if (
      typeof options.principalId !== "string" ||
      typeof options.resourceId !== "string"
    ) {
      throw new TypeError("Worker identity and resource are required");
    }

    const decision =
      await this.authorizationProvider.authorize({
        principalId: options.principalId,
        action: "notification.worker.execute",
        resourceId: options.resourceId,
        operatorReference: options.operatorReference
      });

    if (!decision || decision.authorized !== true) {
      throw new Error("Notification execution authorization denied");
    }

    return decision;
  }
}
