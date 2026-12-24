/*
 * BALABASE RESTORE AUTHORIZATION SERVICE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { RestoreExecutionRequestValidator } from "./restore-execution-request-validator.js";

export class RestoreAuthorizationService {
  constructor(options = {}) {
    if (typeof options.provider?.authorize !== "function") {
      throw new TypeError("Authorization provider required");
    }

    if (typeof options.auditRecorder?.record !== "function") {
      throw new TypeError("Audit recorder required");
    }

    this.provider = options.provider;
    this.auditRecorder = options.auditRecorder;
  }

  async authorize(request) {
    RestoreExecutionRequestValidator.validate(request);

    try {
      const decision = await this.provider.authorize(request);

      if (!decision || decision.authorized !== true) {
        throw new Error("Restore authorization denied");
      }

      await this.auditRecorder.record(decision);
      return decision;
    } catch (error) {
      await this.auditRecorder.record({
        authorized: false,
        action: "database.restore",
        projectId: request.projectId,
        resourceId: request.resourceId,
        reason: "authorization-failed"
      });

      throw error;
    }
  }
}
