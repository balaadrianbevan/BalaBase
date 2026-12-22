
/*
 * BALABASE RESTORE AUTHORIZATION ENFORCER
 * Version: 1.0.0
 *
 * Requires trusted authorization before restoration.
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
      throw new TypeError("Authorization provider required");
    }

    this.authorizationProvider = options.authorizationProvider;
    this.auditRecorder = options.auditRecorder ?? null;
  }

  async enforce(request = {}) {
    const authorization = await this.authorizationProvider.authorize({
      principalId: request.principalId,
      action: "database.restore",
      resourceId: request.resourceId,
      operatorReference: request.operatorReference
    });

    if (authorization.authorized !== true) {
      throw new Error("Restore authorization denied");
    }

    if (this.auditRecorder) {
      await this.auditRecorder.record({
        ...authorization,
        authorized: true
      });
    }

    return authorization;
  }
}
