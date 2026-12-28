/*
 * BALABASE PLATFORM OPERATOR RESTORE AUTHORIZATION PROVIDER
 * Version: 1.0.0
 * Adapts explicit platform-operator decisions to the persistent
 * single-use restore authorization lifecycle.
 * FOR THE GLORY OF YAHUAH
 */

import {
  PLATFORM_OPERATIONS
} from "../security/platform-operator-authorization.js";

const ACTION = PLATFORM_OPERATIONS.DATABASE_RESTORE;
const CONFIRMATION = "RESTORE_ALL_DATABASES";

export class PlatformOperatorRestoreAuthorizationProvider {
  constructor(options = {}) {
    if (
      !options.authorization ||
      typeof options.authorization.authorize !== "function" ||
      typeof options.authorization.verify !== "function"
    ) {
      throw new TypeError("Platform operator authorization is required.");
    }

    this.authorization = options.authorization;
  }

  async authorize(request = {}) {
    if (!request || typeof request !== "object") {
      throw new TypeError("A platform restore authorization request is required.");
    }

    if (request.action !== ACTION) {
      throw new Error("Unsupported platform restore action.");
    }

    if (request.projectId !== null && request.projectId !== undefined) {
      throw new Error("Platform restore authorization cannot be project-scoped.");
    }

    if (request.confirmation !== CONFIRMATION) {
      throw new Error("Explicit global database restore confirmation is required.");
    }

    if (
      typeof request.principalId !== "string" ||
      !request.principalId.trim() ||
      typeof request.resourceId !== "string" ||
      !request.resourceId.trim() ||
      typeof request.operatorReference !== "string" ||
      !request.operatorReference.trim()
    ) {
      throw new TypeError("Trusted principal, restore resource and operator reference are required.");
    }

    const decision = this.authorization.authorize({
      securityContext: request.securityContext,
      action: ACTION,
      confirmation: CONFIRMATION,
      operatorReference: request.operatorReference
    });

    if (decision.principalId !== request.principalId) {
      throw new Error("Platform operator identity does not match the authenticated principal.");
    }

    return Object.freeze({
      ...decision,
      authorized: true,
      action: ACTION,
      resourceId: request.resourceId,
      projectId: null,
      confirmation: CONFIRMATION
    });
  }

  async verify(decision, request = {}) {
    try {
      if (
        !decision ||
        decision.authorized !== true ||
        decision.action !== ACTION ||
        decision.projectId !== null ||
        decision.resourceId !== request.resourceId ||
        decision.principalId !== request.principalId ||
        decision.operatorReference !== request.operatorReference ||
        request.action !== ACTION ||
        request.projectId !== null ||
        request.confirmation !== CONFIRMATION
      ) {
        return false;
      }

      return this.authorization.verify(decision, {
        securityContext: request.securityContext,
        action: ACTION,
        confirmation: CONFIRMATION,
        operatorReference: request.operatorReference
      }) === true;
    } catch {
      return false;
    }
  }
}
