/*
 * BALABASE NOTIFICATION AUTHORIZATION ADAPTER
 * Version: 1.1.0
 *
 * Routes worker authorization through the complete
 * authorization lifecycle.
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
      throw new TypeError("Authorization lifecycle required");
    }

    this.authorizationProvider = options.authorizationProvider;
  }

  async authorize(request = {}) {
    const authorization =
      await this.authorizationProvider.authorize({
        principalId: request.principalId,
        action: "notification.worker.execute",
        resourceId: request.resourceId,
        operatorReference: request.operatorReference,
        projectId: request.projectId
      });

    if (
      !authorization ||
      authorization.authorized !== true ||
      authorization.consumed !== true
    ) {
      throw new Error("Worker authorization denied");
    }

    return authorization;
  }
}
