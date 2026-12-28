/*
 * BALABASE STAGE 17 RESTORE AUTHORIZATION BINDING
 * Version: 1.0.0
 *
 * Binds trusted identity to a specific restore
 * authorization request.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreAuthorizationBinding {
  constructor(options = {}) {
    if (!options.authorizationLifecycle) {
      throw new TypeError("Authorization lifecycle is required.");
    }

    this.lifecycle = options.authorizationLifecycle;
  }

  async authorize(context) {
    if (!context || typeof context !== "object") {
      throw new TypeError("Restore context is required.");
    }

    const principal = context.principal;

    if (!principal?.principalId || !principal?.projectId) {
      throw new Error("Trusted principal context is incomplete.");
    }

    const destinationPath = context.restoreInput?.destinationPath;

    if (
      typeof destinationPath !== "string" ||
      destinationPath.trim() === ""
    ) {
      throw new Error("Restore destination is required.");
    }

    return this.lifecycle.authorize({
      principalId: principal.principalId,
      projectId: principal.projectId,
      operatorReference: principal.operatorReference,
      action: "database:restore",
      resourceId: destinationPath,
      requestId: context.requestId
    });
  }
}
