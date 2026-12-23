/*
 * BALABASE STAGE 17 RESTORE ROUTE HANDLER
 * Version: 1.0.0
 *
 * Framework-independent restore request handler.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreRouteHandler {
  constructor(options = {}) {
    if (!options.contextFactory) {
      throw new TypeError("Context factory is required.");
    }

    if (
      !options.restoreAdapter ||
      typeof options.restoreAdapter.restore !== "function"
    ) {
      throw new TypeError("Restore adapter is required.");
    }

    this.contextFactory = options.contextFactory;
    this.restoreAdapter = options.restoreAdapter;
    this.auditRecorder = options.auditRecorder || null;
  }

  async handle(request) {
    try {
      if (!request || typeof request !== "object") {
        throw new TypeError("Request is required.");
      }

      const context = await this.contextFactory.create(
        request,
        request.body || {}
      );

      const result = await this.restoreAdapter.restore(context);

      return {
        status: 200,
        body: {
          success: true,
          result
        }
      };
    } catch (error) {
      if (this.auditRecorder) {
        await this.auditRecorder.record({
          eventType: "database_restore_request_failed",
          outcome: "denied",
          errorCode: "RESTORE_REQUEST_FAILED"
        }).catch(() => {});
      }

      return {
        status: 403,
        body: {
          success: false,
          error: "Restore request could not be authorized or completed."
        }
      };
    }
  }
}
