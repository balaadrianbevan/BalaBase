/*
 * BALABASE RESTORE AUTHORIZATION ENFORCER
 * Version: 1.1.0
 *
 * Routes restore authorization through the complete
 * authorization lifecycle.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryRestoreAuthorizationEnforcer {
  constructor(options = {}) {
    if (
      !options.authorizationProvider ||
      typeof options.authorizationProvider.authorize !== "function"
    ) {
      throw new TypeError("Authorization lifecycle required");
    }

    this.authorizationProvider = options.authorizationProvider;
  }

  async enforce(request = {}) {
    const authorization =
      await this.authorizationProvider.authorize({
        principalId: request.principalId,
        action: "database.restore",
        resourceId: request.resourceId,
        operatorReference: request.operatorReference,
        projectId: request.projectId
      });

    if (
      !authorization ||
      authorization.authorized !== true ||
      authorization.consumed !== true
    ) {
      throw new Error("Restore authorization denied");
    }

    return authorization;
  }
}
