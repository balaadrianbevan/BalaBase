/*
 * BALABASE STAGE 17 RESTORE COORDINATOR ADAPTER
 * Version: 1.0.0
 *
 * Provides a controlled interface between
 * authorization and restore execution.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreCoordinatorAdapter {
  constructor(options = {}) {
    if (
      !options.coordinator ||
      typeof options.coordinator.restore !== "function"
    ) {
      throw new TypeError("Restore coordinator is required.");
    }

    if (!options.authorizationBinding) {
      throw new TypeError("Authorization binding is required.");
    }

    this.coordinator = options.coordinator;
    this.authorizationBinding = options.authorizationBinding;
  }

  async restore(context) {
    if (!context || typeof context !== "object") {
      throw new TypeError("Restore context is required.");
    }

    const authorization =
      await this.authorizationBinding.authorize(context);

    if (!authorization || authorization.consumed !== true) {
      throw new Error("Restore authorization was not consumed.");
    }

    return this.coordinator.restore({
      ...context.restoreInput,
      principalId: context.principal.principalId,
      projectId: context.principal.projectId,
      operatorReference: context.principal.operatorReference,
      authorizationId: authorization.authorizationId,
      authorization
    });
  }
}
