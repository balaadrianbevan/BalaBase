/*
 * BALABASE RESTORE EXECUTION ADAPTER
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreExecutionAdapter {
  constructor(options = {}) {
    if (typeof options.restoreCoordinator?.restore !== "function") {
      throw new TypeError("A valid restore coordinator is required");
    }

    this.coordinator = options.restoreCoordinator;
  }

  async execute(request = {}, authorization = {}) {
    if (authorization.consumed !== true) {
      throw new Error("Restore execution requires consumed authorization");
    }

    if (
      typeof authorization.authorizationId !== "string" ||
      authorization.authorizationId.trim() === ""
    ) {
      throw new Error("A valid authorization ID is required");
    }

    if (
      typeof authorization.principalId !== "string" ||
      typeof authorization.projectId !== "string"
    ) {
      throw new Error("Trusted principal and project are required");
    }

    return this.coordinator.restore({
      request,
      authorization: {
        authorizationId: authorization.authorizationId,
        principalId: authorization.principalId,
        projectId: authorization.projectId,
        action: authorization.action,
        resourceId: authorization.resourceId,
        consumed: true
      }
    });
  }
}
