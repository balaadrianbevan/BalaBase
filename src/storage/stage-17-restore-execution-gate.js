/*
 * BALABASE RESTORE EXECUTION GATE
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreExecutionGate {
  constructor(options = {}) {
    if (
      !options.authorizationLifecycle ||
      typeof options.authorizationLifecycle.authorize !== "function"
    ) {
      throw new TypeError("Authorization lifecycle is required");
    }

    if (
      !options.restoreService ||
      typeof options.restoreService.restoreDatabase !== "function"
    ) {
      throw new TypeError("Restore service is required");
    }

    this.authorizationLifecycle =
      options.authorizationLifecycle;

    this.restoreService = options.restoreService;
    this.requestValidator = options.requestValidator;
    this.contextValidator = options.contextValidator;
    this.scopeValidator = options.scopeValidator;
  }

  async execute(request = {}, trustedContext) {
    const context =
      this.contextValidator.validate(trustedContext);

    const validatedRequest =
      this.requestValidator.validate(request);

    if (validatedRequest.projectId !== context.projectId) {
      throw new Error("Restore project scope mismatch");
    }

    const scope = this.scopeValidator.validate({
      principalId: context.userId,
      projectId: context.projectId,
      resourceId: validatedRequest.destinationPath,
      action: "database.restore"
    });

    const authorization =
      await this.authorizationLifecycle.authorize({
        principalId: scope.principalId,
        projectId: scope.projectId,
        resourceId: scope.resourceId,
        action: scope.action,
        operatorReference:
          validatedRequest.operatorReference
      });

    if (
      !authorization ||
      authorization.authorized !== true ||
      authorization.consumed !== true
    ) {
      throw new Error("Restore authorization was not consumed");
    }

    return this.restoreService.restoreDatabase({
      backupPath: validatedRequest.backupPath,
      destinationPath: validatedRequest.destinationPath,
      expectedSHA256: validatedRequest.expectedSHA256,
      confirmOfflineRestore: true,
      overwrite: validatedRequest.overwrite
    });
  }
}
