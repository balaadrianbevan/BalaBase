/*
 * BALABASE STAGE 17 RESTORE EXECUTION REQUEST BUILDER
 * Version: 1.0.0
 *
 * Constructs restore execution input using trusted
 * context and validated authorization evidence.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreExecutionRequestBuilder {
  constructor(options = {}) {
    if (
      !options.authorizationValidator ||
      typeof options.authorizationValidator.validate !== "function"
    ) {
      throw new TypeError("Authorization validator is required.");
    }

    this.authorizationValidator = options.authorizationValidator;
  }

  build(context, authorization) {
    if (!context || typeof context !== "object") {
      throw new TypeError("Restore context is required.");
    }

    const principal = context.principal;
    const input = context.restoreInput;

    if (
      !principal?.principalId ||
      !principal?.projectId ||
      !input?.destinationPath ||
      !input?.backupPath
    ) {
      throw new Error("Restore execution context is incomplete.");
    }

    const validatedAuthorization =
      this.authorizationValidator.validate(
        authorization,
        {
          principalId: principal.principalId,
          projectId: principal.projectId,
          action: "database:restore"
        }
      );

    return Object.freeze({
      backupPath: input.backupPath,
      destinationPath: input.destinationPath,
      expectedSha256: input.expectedSha256,
      offlineConfirmed: input.offlineConfirmed === true,
      principalId: principal.principalId,
      projectId: principal.projectId,
      operatorReference: principal.operatorReference,
      authorizationId: validatedAuthorization.authorizationId,
      authorization: validatedAuthorization
    });
  }
}
