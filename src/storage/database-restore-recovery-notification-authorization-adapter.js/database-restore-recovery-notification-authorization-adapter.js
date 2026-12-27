/*
 * BALABASE NOTIFICATION WORKER AUTHORIZATION ADAPTER
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationAuthorizationAdapter {
  constructor({ authorizationProvider } = {}) {
    if (
      !authorizationProvider ||
      typeof authorizationProvider.authorize !== "function"
    ) {
      throw new TypeError("Authorization lifecycle is required.");
    }

    this.authorizationProvider = authorizationProvider;
  }

  async authorize(request = {}) {
    if (
      typeof request.principalId !== "string" ||
      !request.principalId.trim() ||
      typeof request.resourceId !== "string" ||
      !request.resourceId.trim() ||
      typeof request.operatorReference !== "string" ||
      !request.operatorReference.trim()
    ) {
      throw new TypeError("A valid worker authorization request is required.");
    }

    const authorization = await this.authorizationProvider.authorize({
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
      throw new Error("Notification worker authorization denied.");
    }

    return authorization;
  }
}
